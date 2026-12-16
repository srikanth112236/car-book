import { ForbiddenException } from '@nestjs/common';
import { QuotaService } from './quota.service';

function svcWith(opts: {
  tenant: any;
  config?: any;
  plan?: any;
  counts?: Record<string, number>;
}) {
  const tenants: any = {
    findOne: () => ({ lean: async () => opts.tenant }),
    db: {
      collection: (name: string) => ({
        countDocuments: async () => opts.counts?.[name] ?? 0,
      }),
    },
  };
  const platform: any = {
    findOne: () => ({ lean: async () => opts.config ?? {} }),
  };
  const plans: any = {
    findById: () => ({
      lean: async () => opts.plan ?? null,
      catch: () => null,
    }),
  };
  return new QuotaService(tenants, platform, plans);
}

describe('QuotaService', () => {
  it('blocks a trial vehicle above the configured limit', async () => {
    const svc = svcWith({
      tenant: { status: 'trial_active', companyId: 'c1' },
      config: { trialVehicleLimit: 3 },
      counts: { vehicles: 3 },
    });
    await expect(svc.assertCanAdd('c1', 'vehicle')).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('allows creation below the limit', async () => {
    const svc = svcWith({
      tenant: { status: 'trial_active', companyId: 'c1' },
      config: { trialVehicleLimit: 3 },
      counts: { vehicles: 2 },
    });
    await expect(svc.assertCanAdd('c1', 'vehicle')).resolves.toBeUndefined();
  });

  it('honours a tenant-specific override', async () => {
    const svc = svcWith({
      tenant: { status: 'trial_active', companyId: 'c1', customTrialDriverLimit: 10 },
      config: { trialDriverLimit: 2 },
      counts: { drivers: 5 },
    });
    await expect(svc.assertCanAdd('c1', 'driver')).resolves.toBeUndefined();
  });

  it('uses plan entitlements for a paid tenant (0 = unlimited)', async () => {
    const svc = svcWith({
      tenant: {
        status: 'active',
        companyId: 'c1',
        subscriptionExpiresAt: new Date(Date.now() + 86_400_000),
        currentPlanId: 'p1',
      },
      plan: { maxVehicles: 0, maxDrivers: 5 },
      counts: { vehicles: 999, drivers: 5 },
    });
    await expect(svc.assertCanAdd('c1', 'vehicle')).resolves.toBeUndefined();
    await expect(svc.assertCanAdd('c1', 'driver')).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('honours a tenant limit override stored under the catalogue override key', async () => {
    const svc = svcWith({
      tenant: {
        status: 'active',
        companyId: 'c1',
        subscriptionExpiresAt: new Date(Date.now() + 86_400_000),
        currentPlanId: 'p1',
        limitOverrides: { vehicles: 1 },
      },
      plan: { maxVehicles: 0 },
      counts: { vehicles: 1 },
    });
    await expect(svc.assertCanAdd('c1', 'vehicle')).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('is a no-op when the tenant is unknown', async () => {
    const svc = svcWith({
      tenant: null,
      counts: { vehicles: 999 },
    });
    await expect(svc.assertCanAdd('missing', 'vehicle')).resolves.toBeUndefined();
  });
});
