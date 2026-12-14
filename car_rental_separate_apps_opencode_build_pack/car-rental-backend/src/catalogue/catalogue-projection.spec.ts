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
});
