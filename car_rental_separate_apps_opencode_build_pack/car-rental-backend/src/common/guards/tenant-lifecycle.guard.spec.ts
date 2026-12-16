import { ForbiddenException } from '@nestjs/common';
import { TenantLifecycleGuard } from './tenant-lifecycle.guard';
import { TenantLifecycleService } from '../lifecycle/tenant-lifecycle.service';

function makeGuard(tenant: any) {
  const tenants = {
    findOne: () => ({ lean: async () => tenant }),
  };
  const platform = {
    findOne: () => ({
      lean: async () => ({
        gracePeriodDays: 3,
        whitelistedRoutes: ['/saas', '/auth', '/settings/export', '/users/profile', '/users/me'],
      }),
    }),
  };
  return new TenantLifecycleGuard(
    { getAllAndOverride: () => false } as any,
    new TenantLifecycleService(tenants as any, platform as any),
  );
}

function ctx(path: string, method: string, url: string, user: any): any {
  return {
    getHandler: () => ({ name: 'x' }),
    getClass: () => ({ name: 'XController' }),
    switchToHttp: () => ({
      getRequest: () => ({ path, method, url, originalUrl: url, user }),
    }),
  };
}

describe('TenantLifecycleGuard path handling', () => {
  it('does not let a query string whitelist a pending-payment tenant', async () => {
    const guard = makeGuard({ companyId: 'c1', status: 'trial_pending_payment' });
    await expect(
      guard.canActivate(ctx('/api/v1/bookings', 'POST', '/api/v1/bookings?next=/saas', {
        companyId: 'c1', role: 'TENANT_ADMIN',
      })),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('blocks writes for a frozen tenant even with a whitelisted query string', async () => {
    const guard = makeGuard({
      companyId: 'c1',
      status: 'frozen',
      trialExpiresAt: new Date(Date.now() - 86400000),
    });
    await expect(
      guard.canActivate(ctx('/api/v1/bookings', 'POST', '/api/v1/bookings?next=/saas', {
        companyId: 'c1', role: 'TENANT_ADMIN',
      })),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('allows whitelisted auth/saas routes for a pending-payment tenant even under /api/v1 prefix', async () => {
    const guard = makeGuard({ companyId: 'c1', status: 'trial_pending_payment' });
    await expect(
      guard.canActivate(ctx('/api/v1/auth/me', 'GET', '/api/v1/auth/me', {
        companyId: 'c1', role: 'TENANT_ADMIN',
      })),
    ).resolves.toBe(true);
    await expect(
      guard.canActivate(ctx('/api/v1/saas/my-subscription', 'GET', '/api/v1/saas/my-subscription', {
        companyId: 'c1', role: 'TENANT_ADMIN',
      })),
    ).resolves.toBe(true);
    await expect(
      guard.canActivate(ctx('/api/v1/users/profile', 'PATCH', '/api/v1/users/profile', {
        companyId: 'c1', role: 'TENANT_ADMIN',
      })),
    ).resolves.toBe(true);
    await expect(
      guard.canActivate(ctx('/api/v1/bookings', 'GET', '/api/v1/bookings', {
        companyId: 'c1', role: 'TENANT_ADMIN',
      })),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('allows onboarding and tour progress routes while trial payment or freeze gates are active', async () => {
    const pending = makeGuard({ companyId: 'c1', status: 'trial_pending_payment' });
    await expect(
      pending.canActivate(ctx('/api/v1/onboarding/state', 'GET', '/api/v1/onboarding/state', {
        companyId: 'c1', role: 'TENANT_ADMIN',
      })),
    ).resolves.toBe(true);
    await expect(
      pending.canActivate(ctx('/api/v1/onboarding/complete', 'POST', '/api/v1/onboarding/complete', {
        companyId: 'c1', role: 'TENANT_ADMIN',
      })),
    ).resolves.toBe(true);
    await expect(
      pending.canActivate(ctx('/api/v1/tours/progress', 'GET', '/api/v1/tours/progress', {
        companyId: 'c1', role: 'TENANT_ADMIN',
      })),
    ).resolves.toBe(true);

    const frozen = makeGuard({
      companyId: 'c1',
      status: 'frozen',
      trialExpiresAt: new Date(Date.now() - 86400000),
    });
    await expect(
      frozen.canActivate(ctx('/api/v1/tours/preferences', 'PATCH', '/api/v1/tours/preferences', {
        companyId: 'c1', role: 'TENANT_ADMIN',
      })),
    ).resolves.toBe(true);
    await expect(
      frozen.canActivate(ctx('/api/v1/bookings', 'POST', '/api/v1/bookings', {
        companyId: 'c1', role: 'TENANT_ADMIN',
      })),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('allows a read in freeze mode', async () => {
    const guard = makeGuard({
      companyId: 'c1',
      status: 'frozen',
      trialExpiresAt: new Date(Date.now() - 86400000),
    });
    await expect(
      guard.canActivate(ctx('/api/v1/bookings', 'GET', '/api/v1/bookings', {
        companyId: 'c1', role: 'TENANT_ADMIN',
      })),
    ).resolves.toBe(true);
  });
});
