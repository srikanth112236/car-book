import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Tenant, TenantDocument } from '../../tenants/schemas/tenant.schema';
import { PlatformSettings, PlatformSettingsDocument } from '../../superadmin/schemas/platform-settings.schema';

export type LifecycleDecision = {
  allowed: boolean;
  readOnly: boolean;
  tenant: any;
  reason?: string;
  daysPastExpiry: number;
  graceDays: number;
};

const DEFAULT_WHITELIST = ['/saas', '/auth', '/onboarding', '/tours', '/settings/export', '/tenant-support', '/users/profile', '/users/me', '/health'];
/** Always allowed during trial/expiry gates so setup and tour prefs never lock out. */
const MANDATORY_WHITELIST = ['/onboarding', '/tours'];

/** Normalize Express/Nest request paths to the app-relative form used by whitelists. */
export function normalizeLifecyclePath(raw: string): string {
  return (
    String(raw || '/')
      .split('?')[0]
      .toLowerCase()
      .replace(/^\/api(?:\/v\d+)?/, '') || '/'
  );
}

@Injectable()
export class TenantLifecycleService {
  constructor(
    @InjectModel(Tenant.name) private readonly tenants: Model<TenantDocument>,
    @InjectModel(PlatformSettings.name) private readonly platform: Model<PlatformSettingsDocument>,
  ) {}

  private matches(path: string, prefix: string): boolean {
    const p = String(prefix || '').toLowerCase().replace(/\/+$/, '');
    return Boolean(p) && (path === p || path.startsWith(`${p}/`));
  }

  async evaluate(
    companyId: string,
    opts: { path?: string; method?: string; write?: boolean } = {},
  ): Promise<LifecycleDecision> {
    const tenant: any = await this.tenants.findOne({ companyId }).lean();
    if (!tenant) {
      return { allowed: true, readOnly: false, tenant: null, daysPastExpiry: 0, graceDays: 3 };
    }

    const path = normalizeLifecyclePath(String(opts.path || '/'));
    const method = String(opts.method || 'GET').toUpperCase();
    const write = opts.write === true || ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method);
    const config: any = await this.platform.findOne({ configKey: 'global_config' }).lean().catch(() => null);
    const graceDays = Number(config?.gracePeriodDays ?? 3);
    const configuredWhitelist: string[] = Array.isArray(config?.whitelistedRoutes) && config.whitelistedRoutes.length
      ? config.whitelistedRoutes
      : DEFAULT_WHITELIST;
    const whitelist: string[] = Array.from(new Set([...configuredWhitelist, ...MANDATORY_WHITELIST]));
    const whitelisted = whitelist.some((prefix) => this.matches(path, prefix));

    if (['suspended', 'expired_wiped', 'trial_expired'].includes(String(tenant.status))) {
      return {
        allowed: whitelisted,
        readOnly: false,
        tenant,
        reason: 'Tenant account is not active',
        daysPastExpiry: 0,
        graceDays,
      };
    }

    if (String(tenant.status) === 'trial_pending_payment' && !whitelisted) {
      return {
        allowed: false,
        readOnly: false,
        tenant,
        reason: 'Workspace is awaiting plan payment. Complete billing setup to unlock the workspace.',
        daysPastExpiry: 0,
        graceDays,
      };
    }

    const now = Date.now();
    const subExp = tenant.subscriptionExpiresAt ? new Date(tenant.subscriptionExpiresAt).getTime() : 0;
    const trialExp = tenant.trialExpiresAt ? new Date(tenant.trialExpiresAt).getTime() : 0;
    const paidActive = tenant.status === 'active' && subExp > now;
    const expiry = !paidActive && subExp > 0 ? subExp : !paidActive && trialExp > 0 ? trialExp : 0;
    const expired =
      !paidActive &&
      (tenant.status === 'frozen' ||
        tenant.status === 'trial_expired' ||
        tenant.status === 'expired_wiped' ||
        (expiry > 0 && expiry < now));
    if (!expired) {
      return { allowed: true, readOnly: false, tenant, daysPastExpiry: 0, graceDays };
    }

    const daysPastExpiry = expiry > 0 ? Math.floor((now - expiry) / 86400000) : 0;
    const hardLocked = !tenant.isLockoutBypassed && (daysPastExpiry >= graceDays || tenant.isFrozenOverride);

    if (hardLocked) {
      return {
        allowed: whitelisted,
        readOnly: false,
        tenant,
        reason: `Account locked: subscription expired over ${graceDays} days ago. Renew or export your data.`,
        daysPastExpiry,
        graceDays,
      };
    }

    return {
      allowed: !write || whitelisted,
      readOnly: true,
      tenant,
      reason: write && !whitelisted
        ? 'Account is in Freeze Mode due to expired subscription. Renew your plan to continue writes.'
        : undefined,
      daysPastExpiry,
      graceDays,
    };
  }

  async assertActive(companyId: string): Promise<void> {
    const decision = await this.evaluate(companyId);
    if (!decision.allowed) throw new Error(decision.reason || 'Tenant is not active');
  }
}
