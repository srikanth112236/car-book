import { SubscriptionsService } from './subscriptions.service';

function makeService(discount: any, options: { payments?: number } = {}) {
  const planModel = {
    findOne: jest.fn().mockReturnValue({
      lean: async () => ({ _id: 'plan-1', monthlyFee: 1000, name: 'Executive' }),
    }),
  };
  const discounts = {
    findOne: jest.fn().mockReturnValue({ lean: async () => discount }),
    updateOne: jest.fn().mockResolvedValue({ matchedCount: 1 }),
  };
  const payments = {
    countDocuments: jest.fn().mockResolvedValue(options.payments ?? 0),
    findOne: jest.fn().mockReturnValue({ lean: async () => null }),
  };
  const service = new (SubscriptionsService as any)(
    planModel,
    {},
    {},
    payments,
    {},
    discounts,
    { next: jest.fn().mockResolvedValue('PAY-000001') },
    undefined,
    undefined,
    { publish: jest.fn() },
    undefined,
  );
  return { service, discounts, payments, planModel };
}

describe('SubscriptionsService subscription promos', () => {
  it('applies a percentage promo to the first cycle only', async () => {
    const { service } = makeService({
      code: 'SAVE10',
      kind: 'percentage',
      value: 10,
      active: true,
      perCustomerLimit: 1,
    });

    const result = await service.validateSubscriptionPromo('company-1', 'save10', 'plan-1', 'customer-1');

    expect(result.eligible).toBe(true);
    expect(result.code).toBe('SAVE10');
    expect(result.discount).toBe(100);
    expect(result.monthlyFee).toBe(1000);
    expect(result.finalFirstPayment).toBe(900);
  });

  it('caps a fixed promo at the plan price', async () => {
    const { service } = makeService({
      code: 'BIG',
      kind: 'fixed',
      value: 5000,
      active: true,
    });

    const result = await service.validateSubscriptionPromo('company-1', 'BIG', 'plan-1', 'customer-1');

    expect(result.eligible).toBe(true);
    expect(result.discount).toBe(1000);
    expect(result.finalFirstPayment).toBe(0);
  });

  it('rejects an expired promo', async () => {
    const { service } = makeService({
      code: 'OLD',
      kind: 'percentage',
      value: 20,
      active: true,
      validTo: new Date(Date.now() - 86_400_000),
    });

    const result = await service.validateSubscriptionPromo('company-1', 'OLD', 'plan-1');

    expect(result.eligible).toBe(false);
    expect(result.reason).toMatch(/expired/i);
  });

  it('rejects a promo once the per-customer limit is used', async () => {
    const { service } = makeService(
      { code: 'ONCE', kind: 'fixed', value: 250, active: true, perCustomerLimit: 1 },
      { payments: 1 },
    );

    const result = await service.validateSubscriptionPromo('company-1', 'ONCE', 'plan-1', 'customer-1');

    expect(result.eligible).toBe(false);
    expect(result.reason).toMatch(/per-customer/i);
  });

  it('rejects an exhausted usage limit', async () => {
    const { service } = makeService({
      code: 'LIMITED',
      kind: 'fixed',
      value: 100,
      active: true,
      usageLimit: 5,
      usedCount: 5,
    });

    const result = await service.validateSubscriptionPromo('company-1', 'LIMITED', 'plan-1');

    expect(result.eligible).toBe(false);
    expect(result.reason).toMatch(/usage limit/i);
  });

  it('rejects a promo restricted to vehicle bookings', async () => {
    const { service } = makeService({
      code: 'SUVONLY',
      kind: 'percentage',
      value: 15,
      active: true,
      vehicleCategory: 'SUV',
    });

    const result = await service.validateSubscriptionPromo('company-1', 'SUVONLY', 'plan-1');

    expect(result.eligible).toBe(false);
    expect(result.reason).toMatch(/not subscription/i);
  });
});
