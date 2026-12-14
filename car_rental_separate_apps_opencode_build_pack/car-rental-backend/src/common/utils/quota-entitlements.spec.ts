import { QuotaService } from './quota.service';
import { entitlementsCache, invalidateTenantCache } from '../security/tenant-cache';

function service(state: {
  tenant: any;
  plan: any;
  flags?: any[];
  branchConfig?: any;
}) {
  const tenants = {
    findOne: jest.fn(() => ({ lean: async () => state.tenant })),
    db: {
      collection: jest.fn((name: string) => {
        if (name === 'featureflags') {
          return { find: () => ({ toArray: async () => state.flags ?? [] }) };
        }
        return { findOne: jest.fn(async () => state.branchConfig ?? null) };
      }),
    },
  };
  const plans = {
    findById: jest.fn(() => ({ lean: async () => state.plan })),
    findOne: jest.fn(() => ({ lean: async () => state.plan })),
  };
  return new QuotaService(tenants as any, {} as any, plans as any);
}

describe('QuotaService.resolveFeature (S6 single resolver)', () => {
  const tenant = { companyId: 'c1', currentPlanId: 'p1', featureOverrides: { planOnly: false } };
  const plan = { featureMatrix: { planOnly: true, planOff: false, planOn: true } };
  const flags = [{ key: 'legacyOn', enabled: true }];
  const branchConfig = { featureOverrides: { planOff: true } };

  beforeEach(() => entitlementsCache.clear());

  it('tenant override wins over the plan matrix', async () => {
    const svc = service({ tenant, plan, flags, branchConfig });
    expect(await svc.resolveFeature('c1', 'planOnly')).toBe(false);
  });

  it('branch override beats the plan but not the tenant override', async () => {
    const svc = service({ tenant, plan, flags, branchConfig });
    expect(await svc.resolveFeature('c1', 'planOff')).toBe(false);
    expect(await svc.resolveFeature('c1', 'planOff', 'b1')).toBe(true);
    expect(await svc.resolveFeature('c1', 'planOnly', 'b1')).toBe(false);
  });

  it('falls back to plan, then legacy flag, then default false', async () => {
    const svc = service({ tenant, plan, flags });
    expect(await svc.resolveFeature('c1', 'planOn')).toBe(true);
    expect(await svc.resolveFeature('c1', 'planOff')).toBe(false);
    expect(await svc.resolveFeature('c1', 'legacyOn')).toBe(true);
    expect(await svc.resolveFeature('c1', 'unknownFlag')).toBe(false);
  });

  it('caches per company and is cleared by invalidateTenantCache', async () => {
    const state: any = { tenant, plan, flags };
    const svc = service(state);
    expect(await svc.resolveFeature('c1', 'planOn')).toBe(true);
    state.plan = { featureMatrix: { planOn: false } };
    expect(await svc.resolveFeature('c1', 'planOn')).toBe(true); // cached
    invalidateTenantCache('c1');
    expect(await svc.resolveFeature('c1', 'planOn')).toBe(false); // re-read
  });
});
