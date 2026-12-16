import { SaasTenantBillingService } from './saas-tenant-billing.service';

function service(): any {
  return new (SaasTenantBillingService as any)(...Array(20).fill({}));
}

describe('SaaS billing maths', () => {
  it('splits an inclusive intrastate price into base + CGST + SGST', () => {
    const result = service().splitInclusiveTax(1180, false);
    expect(result.base).toBe(1000);
    expect(result.cgst).toBe(90);
    expect(result.sgst).toBe(90);
    expect(result.igst).toBe(0);
    expect(result.tax).toBe(180);
  });

  it('uses IGST for an interstate subscription', () => {
    const result = service().splitInclusiveTax(1180, true);
    expect(result.base).toBe(1000);
    expect(result.cgst).toBe(0);
    expect(result.sgst).toBe(0);
    expect(result.igst).toBe(180);
  });

  it('builds a deterministic webhook dedupe key', () => {
    const svc = service();
    const payload = {
      event: 'payment.captured',
      payload: { payment: { entity: { id: 'pay_1', order_id: 'order_1' } } },
    };
    expect(svc.webhookKey(payload)).toBe('payment.captured:order_1:pay_1');
    expect(svc.webhookKey({ ...payload, id: 'evt_1' })).toBe('evt_1');
  });

  it('getEntitlements serializes the exact effective feature map from the shared resolver', async () => {
    const tenant = {
      companyId: 'c1',
      status: 'active',
      currentPlanId: 'p1',
      featureOverrides: { apiWebhooks: false, rewards: true },
    };
    const plan = {
      _id: 'p1',
      code: 'gold_multi',
      name: 'Gold Multi-Location',
      featureMatrix: { crmBookings: true, apiWebhooks: true, dispatchDriverDuty: true },
      updatedAt: new Date('2026-01-01T00:00:00Z'),
    };
    // Expected resolver output for branch b1. The endpoint must pass the
    // branch through and return this map unchanged — no local merge logic.
    const effectiveFeatures = {
      crmBookings: true,
      apiWebhooks: false,
      dispatchDriverDuty: false,
      legacyOnly: true,
      rewards: true,
    };
    const resolveFeatures = jest.fn(async () => effectiveFeatures);
    const quotas = {
      snapshot: jest.fn(async () => ({ usage: { vehicle: 2 } })),
      resolveFeatures,
    };
    const deps: any[] = Array(25).fill({});
    deps[0] = {
      findOne: jest.fn(() => ({ lean: async () => tenant })),
    };
    deps[1] = {
      findById: jest.fn(() => ({ lean: async () => plan })),
      findOne: jest.fn(() => ({ lean: async () => plan })),
    };
    deps[24] = quotas;
    const svc: any = new (SaasTenantBillingService as any)(...deps);
    const user: any = {
      sub: 'u1',
      companyId: 'c1',
      role: 'TENANT_ADMIN',
      allBranches: true,
      branchIds: [],
    };

    const result = await svc.getEntitlements(user, 'b1');
    expect(resolveFeatures).toHaveBeenCalledTimes(1);
    expect(resolveFeatures).toHaveBeenCalledWith('c1', 'b1');
    expect(result.branchId).toBe('b1');
    expect(result.features).toEqual(effectiveFeatures);
    for (const [key, value] of Object.entries(effectiveFeatures)) {
      expect(result.features[key]).toBe(value);
    }
    expect(result.plan?.code).toBe('gold_multi');
    expect(result.usage?.vehicle).toBe(2);
    expect(result.planLimits).toBeDefined();
    expect(result.limits).toBeDefined();
    expect(result.catalogue.features.some((f: any) => f.key === 'rewards')).toBe(true);
    expect(result.catalogue.limits.some((l: any) => l.key === 'maxVehicles')).toBe(true);

    const restricted: any = { ...user, allBranches: false, branchIds: ['b2'] };
    await expect(svc.getEntitlements(restricted, 'b1')).rejects.toThrow(/Branch access denied/);
    expect(resolveFeatures).toHaveBeenCalledTimes(1);
  });
});
