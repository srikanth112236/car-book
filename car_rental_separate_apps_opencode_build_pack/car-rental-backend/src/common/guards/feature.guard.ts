import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { FEATURE_KEY } from '../decorators/feature.decorator';
import { IS_PUBLIC_KEY } from '../decorators/auth.decorators';
import { QuotaService } from '../utils/quota.service';

@Injectable()
export class FeatureGuard implements CanActivate {
  constructor(
    private reflector: Reflector,
    private quotas: QuotaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    // Public routes (guest booking/tracking, webhooks) are not plan-gated.
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;
    const req = context.switchToHttp().getRequest();
    // Platform operators have no tenant plan; tenant-scope checks still apply
    // downstream (they get empty/scoped data, not another tenant's records).
    if (req.user?.isPlatformSuperAdmin) return true;
    const flag = this.reflector.getAllAndOverride<string>(FEATURE_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!flag) return true;
    const companyId = req.user?.companyId;
    if (!companyId) throw new ForbiddenException('No company scope');
    // One resolver for plan, tenant override, branch override and legacy flag.
    const branchId = req.user?.activeBranchId || req.headers?.['x-branch-id'] || req.user?.branchIds?.[0];
    const on = await this.quotas.resolveFeature(companyId, flag, branchId ? String(branchId) : undefined);
    if (!on) throw new ForbiddenException(`Feature '${flag}' is disabled on this plan`);
    return true;
  }
}
