import { test, expect } from '@playwright/test';
import { apiDelete, apiGet, apiPatch, apiPost, loginAs, uniqueToken } from './helpers';

/**
 * S1: the unified catalogue projection stays in sync with its source models.
 * Create -> rebuild -> projected; update -> rebuild -> new price;
 * delete -> rebuild -> pruned (no stale row).
 */
test.describe.configure({ timeout: 180_000 });

test.describe('Unified catalogue projection', () => {
  test('projects pricing plans, follows updates and prunes deleted sources', async ({ request }) => {
    const tenant = await loginAs(request, 'tenant');
    const token = uniqueToken('e2e-cat');

    const created = await apiPost(request, tenant.token, '/content/pricing', {
      name: `E2E Catalogue ${token}`,
      description: 'Projection E2E plan',
      price: 4321,
      period: 'per day',
      features: ['Feature A'],
      order: 98,
      active: true,
    });
    expect(created.status).toBe(201);
    const id = String(created.body.data._id);

    const rebuild = await apiPost(request, tenant.token, '/catalogue/rebuild', {});
    expect(rebuild.status).toBeLessThan(400);

    const list = await apiGet(request, tenant.token, '/catalogue?kind=public_pricing');
    const row = list.body.find((item: any) => item.sourceId === id);
    expect(row, 'created pricing plan is projected').toBeTruthy();
    expect(Number(row.priceINR)).toBe(4321);
    expect(row.sourceKey).toBe(`PricingPlan:${id}`);

    await apiPatch(request, tenant.token, `/content/pricing/${id}`, { price: 4322 });
    await apiPost(request, tenant.token, '/catalogue/rebuild', {});
    const afterUpdate = await apiGet(request, tenant.token, '/catalogue?kind=public_pricing');
    expect(Number(afterUpdate.body.find((item: any) => item.sourceId === id)?.priceINR)).toBe(4322);

    await apiDelete(request, tenant.token, `/content/pricing/${id}`);
    const pruned = await apiPost(request, tenant.token, '/catalogue/rebuild', {});
    expect(pruned.status).toBeLessThan(400);
    const afterDelete = await apiGet(request, tenant.token, '/catalogue?kind=public_pricing');
    expect(afterDelete.body.some((item: any) => item.sourceId === id), 'deleted source is pruned').toBe(false);

    // Global kinds remain projected after pruning.
    const all = await apiGet(request, tenant.token, '/catalogue');
    const kinds = new Set((all.body ?? []).map((item: any) => item.kind));
    expect(kinds.has('saas_plan')).toBe(true);
    expect(kinds.has('public_pricing')).toBe(true);
  });
});
