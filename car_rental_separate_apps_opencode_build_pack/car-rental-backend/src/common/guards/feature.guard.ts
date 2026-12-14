import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { FEATURE_KEY } from '../decorators/feature.decorator';
import { QuotaService } from '../utils/quota.service';

@Injectable()
export class FeatureGuard implements CanActivate {
  constructor(
    private reflector: Reflector,
    private quotas: QuotaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const flag = this.reflector.getAllAndOverride<string>(FEATURE_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!flag) return true;
    const req = context.switchToHttp().getRequest();
    const companyId = req.user?.companyId;
    if (!companyId) throw new ForbiddenException('No company scope');
    // One resolver for plan, tenant override, branch override and legacy flag.
    const branchId = req.user?.activeBranchId || req.headers?.['x-branch-id'] || req.user?.branchIds?.[0];
    const on = await this.quotas.resolveFeature(companyId, flag, branchId ? String(branchId) : undefined);
    if (!on) throw new ForbiddenException(`Feature '${flag}' is disabled on this plan`);
    return true;
  }
}
