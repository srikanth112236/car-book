import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { FEATURE_KEY } from '../decorators/feature.decorator';
import { SettingsService } from '../../settings/settings.service';

@Injectable()
export class FeatureGuard implements CanActivate {
  constructor(private reflector: Reflector, private settings: SettingsService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const flag = this.reflector.getAllAndOverride<string>(FEATURE_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!flag) return true;
    const req = context.switchToHttp().getRequest();
    const companyId = req.user?.companyId;
    if (!companyId) throw new ForbiddenException('No company scope');
    const on = await this.settings.isEnabled(companyId, flag);
    if (!on) throw new ForbiddenException(`Feature '${flag}' is disabled`);
    return true;
  }
}
