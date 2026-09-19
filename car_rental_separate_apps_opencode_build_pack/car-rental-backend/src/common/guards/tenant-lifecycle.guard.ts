import { CanActivate, ExecutionContext, ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { IS_PUBLIC_KEY } from '../decorators/auth.decorators';
import { Tenant, TenantDocument } from '../../tenants/schemas/tenant.schema';
import { PlatformSettings, PlatformSettingsDocument } from '../../superadmin/schemas/platform-settings.schema';

const DEFAULT_WHITELISTED_PATHS = ['/saas', '/auth', '/settings/export', '/tenant-support', '/users/profile', '/users/me'];

/**
 * Global tenant lifecycle guard (runs after JwtAuthGuard).
 * Blocks suspended tenants, enforces read-only Freeze Mode (Days 0-3),
 * and hard locks non-whitelisted actions after Day 3 post-expiry.
 * Respects isFrozenOverride / isLockoutBypassed set by the superadmin
 * and gates every expired tenant (including `trial_active` past its
 * trialExpiresAt). Never throws an unhandled 500: DB failures fail open.
 */
@Injectable()
export class TenantLifecycleGuard implements CanActivate {
  private readonly logger = new Logger(TenantLifecycleGuard.name);

  constructor(
    private reflector: Reflector,
    @InjectModel(Tenant.name) private tenants: Model<TenantDocument>,
    @InjectModel(PlatformSettings.name) private platformSettingsModel: Model<PlatformSettingsDocument>,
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

    let tenant: any;
    try {
      tenant = await this.tenants.findOne({ companyId: user.companyId }).lean();
    } catch (err: any) {
      this.logger.warn(`tenant lifecycle DB lookup failed, failing open: ${err.message}`);
      return true;
    }
    if (!tenant) return true;

    if (tenant.status === 'suspended') {
      throw new ForbiddenException(`Tenant is suspended. Please contact platform support.`);
    }

    // Dynamic Expiration & Lockout check.
    // A `trial_active` tenant IS subject to trialExpiresAt — past expiry it must be gated.
    const now = Date.now();
    const subExp = tenant.subscriptionExpiresAt ? new Date(tenant.subscriptionExpiresAt).getTime() : 0;
    const trialExp = tenant.trialExpiresAt ? new Date(tenant.trialExpiresAt).getTime() : 0;
    const paidActive = tenant.status === 'active' && subExp > now;
    const expTime = !paidActive && subExp > 0 ? subExp : !paidActive && trialExp > 0 ? trialExp : 0;
    const isExpired = !paidActive && (
      tenant.status === 'frozen' ||
      tenant.status === 'trial_expired' ||
      tenant.status === 'expired_wiped' ||
      (expTime > 0 && expTime < now)
    );

    if (isExpired) {
      let globalConfig: any = null;
      try {
        globalConfig = await this.platformSettingsModel.findOne({ configKey: 'global_config' }).lean();
      } catch (err: any) {
        this.logger.warn(`platform settings lookup failed, using defaults: ${err.message}`);
      }
      const graceDays = globalConfig?.gracePeriodDays ?? 3;
      const whitelisted = globalConfig?.whitelistedRoutes?.length ? globalConfig.whitelistedRoutes : DEFAULT_WHITELISTED_PATHS;

      const isWhitelistedUrl = whitelisted.some((p: string) => url.startsWith(p) || url.includes(p));

      // Calculate days past expiration
      const daysPast = expTime > 0 ? Math.floor((now - expTime) / (24 * 3600 * 1000)) : 0;

      const isHardLocked = !tenant.isLockoutBypassed && (daysPast >= graceDays || tenant.isFrozenOverride);

      if (isHardLocked) {
        if (!isWhitelistedUrl) {
          throw new ForbiddenException(
            `Account locked: Subscription expired over ${graceDays} days ago. Please renew subscription in SaaS Billing or export your data.`
          );
        }
        return true;
      }

      // Freeze Mode (Day 0 to Day 3): Read-only (GET allowed), mutations blocked
      if (['POST', 'PATCH', 'PUT', 'DELETE'].includes(req.method)) {
        if (!isWhitelistedUrl) {
          throw new ForbiddenException('Account is in Freeze Mode due to expired subscription. Renew your plan to continue writes.');
        }
      }
    }

    return true;
  }
}
