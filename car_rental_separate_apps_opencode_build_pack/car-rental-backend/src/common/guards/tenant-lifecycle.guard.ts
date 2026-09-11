import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { IS_PUBLIC_KEY } from '../decorators/auth.decorators';
import { Tenant, TenantDocument } from '../../tenants/schemas/tenant.schema';

const BLOCKED_STATUSES = new Set(['suspended', 'expired_wiped', 'trial_expired']);

/**
 * Global tenant lifecycle guard (runs after JwtAuthGuard).
 * Blocks suspended/expired_wiped/trial_expired + expired subscriptionExpiresAt.
 * Allows /saas/* + /auth/* so tenants can pay / re-auth.
 */
@Injectable()
export class TenantLifecycleGuard implements CanActivate {
  constructor(
    private reflector: Reflector,
    @InjectModel(Tenant.name) private tenants: Model<TenantDocument>,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    const req = context.switchToHttp().getRequest();
    const url: string = req.url || req.originalUrl || '';

    // Always allow auth + saas billing recovery paths
    if (url.startsWith('/saas') || url.startsWith('/auth') || url.includes('/saas/') || url.includes('/auth/')) {
      return true;
    }
    if (isPublic) return true;

    const user = req.user;
    if (!user?.companyId) return true;
    if (user.isPlatformSuperAdmin) return true;

    const tenant: any = await this.tenants.findOne({ companyId: user.companyId }).lean();
    if (!tenant) return true;

    if (BLOCKED_STATUSES.has(tenant.status)) {
      throw new ForbiddenException(`Tenant ${tenant.status}. Please contact support or renew subscription.`);
    }

    // Expired subscription check (past_due within grace, blocked after)
    if (tenant.subscriptionExpiresAt && new Date(tenant.subscriptionExpiresAt).getTime() < Date.now()) {
      // Active trial still counts as valid
      const isTrialActive =
        tenant.status === 'trial_active' &&
        tenant.trialExpiresAt &&
        new Date(tenant.trialExpiresAt).getTime() > Date.now();
      if (!isTrialActive && tenant.status !== 'past_due') {
        throw new ForbiddenException('Subscription expired. Please renew to continue.');
      }
      if (tenant.status === 'past_due') {
        // past_due: allow read but block writes? For simplicity block mutations
        if (['POST', 'PATCH', 'PUT', 'DELETE'].includes(req.method)) {
          throw new ForbiddenException('Subscription past due. Renew to continue writes.');
        }
      }
    }

    return true;
  }
}
