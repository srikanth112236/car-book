import { CatalogueProjectionService } from './catalogue-projection.service';

function rows(list: any[]) {
  return { find: jest.fn(() => ({ lean: async () => list })) };
}

function service(state: {
  saas?: any[];
  caas?: any[];
  pricing?: any[];
  publicCaas?: any[];
  offers?: any[];
  tenantOffers?: any[];
  promos?: any[];
  items?: any;
}) {
  const items =
    state.items ??
    { findOneAndUpdate: jest.fn().mockResolvedValue({}), deleteMany: jest.fn().mockResolvedValue({ deletedCount: 2 }) };
  const svc = new CatalogueProjectionService(
    items,
    rows(state.saas ?? []) as any,
    rows(state.caas ?? []) as any,
    rows(state.pricing ?? []) as any,
    rows(state.publicCaas ?? []) as any,
    rows(state.offers ?? []) as any,
    rows(state.promos ?? []) as any,
    rows(state.tenantOffers ?? []) as any,
  );
  return { svc, items };
}

describe('CatalogueProjectionService (S1 unified catalogue)', () => {
  it('projects a public pricing plan with its price and a unique source key', async () => {
    const { svc, items } = service({
      pricing: [{ _id: 'pp1', companyId: 'comp1', slug: 'city', name: 'City', price: 1499, period: 'month', active: true, features: ['AC'] }],
    });
    const result = await svc.rebuild('comp1');
    const upsert = items.findOneAndUpdate.mock.calls[0];
    expect(upsert[0]).toEqual({ sourceModel: 'PricingPlan', sourceId: 'pp1' });
    expect(upsert[1].$set).toMatchObject({
      sourceKey: 'PricingPlan:pp1',
      kind: 'public_pricing',
      code: 'city',
      priceINR: 1499,
    });
    expect(result).toMatchObject({ success: true, pruned: 2 });
    expect(result.projected).toBeGreaterThanOrEqual(1);
  });

  it('prunes projection rows whose source is gone', async () => {
    const { svc, items } = service({ pricing: [{ _id: 'pp1', slug: 'city', name: 'City', price: 10, active: true }] });
    await svc.rebuild();
    const prune = items.deleteMany.mock.calls[0][0];
    expect(prune.sourceKey.$nin).toContain('PricingPlan:pp1');
    expect(prune.sourceKey.$nin).not.toContain('PricingPlan:deleted');
  });

  it('company-scoped rebuild never prunes other companies', async () => {
    const { svc, items } = service({});
    await svc.rebuild('comp1');
    const prune = items.deleteMany.mock.calls[0][0];
    expect(prune.$or).toEqual([{ companyId: 'comp1' }, { companyId: { $exists: false } }, { companyId: null }]);
  });

  it('projects tenant offers into the public catalogue', async () => {    const { svc, items } = service({
      tenantOffers: [
        {
          _id: 'of1',
          companyId: 'comp1',
          title: 'Monsoon 20%',
          description: 'Rainy day discount',
          discount: { percent: 20 },
          eligibility: { minDays: 2 },
          validTo: '2026-12-31T00:00:00.000Z',
          status: 'active',
        },
      ],
    });
    await svc.rebuild('comp1');
    const upsert = items.findOneAndUpdate.mock.calls.find((call: any[]) => call[0].sourceModel === 'Offer');
    expect(upsert[1].$set).toMatchObject({
      kind: 'tenant_offer',
      companyId: 'comp1',
      name: 'Monsoon 20%',
      active: true,
    });
    expect(upsert[1].$set.metadata).toMatchObject({ discount: { percent: 20 }, eligibility: { minDays: 2 } });
  });

  it('list defaults to active rows and allows active=all only when the caller asks for it', async () => {
    const find = jest.fn((_filter: any) => ({
      sort: () => ({ limit: () => ({ lean: async () => [] }) }),
    }));
    const { svc } = service({ items: { find } });
    svc.list({ companyId: 'comp1' });
    expect(find.mock.calls[0][0].active).toBe(true);
    svc.list({ companyId: 'comp1', active: 'all' });
    expect(find.mock.calls[1][0].active).toBeUndefined();
    svc.list({ companyId: 'comp1', active: 'false' });
    expect(find.mock.calls[2][0].active).toBeUndefined();
  });
});
