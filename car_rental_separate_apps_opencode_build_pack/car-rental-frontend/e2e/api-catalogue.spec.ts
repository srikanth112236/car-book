import { test, expect } from '@playwright/test';
import { COMPANY_ID, apiDelete, apiGet, apiPatch, apiPost, loginAs, uniqueToken } from './helpers';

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

    const publicBefore = await apiGet(request, undefined, `/public/content/pricing?companyId=${COMPANY_ID}`);
    expect(publicBefore.status).toBe(200);
    expect(
      publicBefore.body.data.some((plan: any) => String(plan._id) === id && Number(plan.price) === 4321),
      'public pricing reads the projection',
    ).toBe(true);

    await apiPatch(request, tenant.token, `/content/pricing/${id}`, { price: 4322 });
    await apiPost(request, tenant.token, '/catalogue/rebuild', {});
    const afterUpdate = await apiGet(request, tenant.token, '/catalogue?kind=public_pricing');
    expect(Number(afterUpdate.body.find((item: any) => item.sourceId === id)?.priceINR)).toBe(4322);
    const publicAfterUpdate = await apiGet(request, undefined, `/public/content/pricing?companyId=${COMPANY_ID}`);
    expect(Number(publicAfterUpdate.body.data.find((plan: any) => String(plan._id) === id)?.price)).toBe(4322);

    await apiDelete(request, tenant.token, `/content/pricing/${id}`);
    const pruned = await apiPost(request, tenant.token, '/catalogue/rebuild', {});
    expect(pruned.status).toBeLessThan(400);
    const afterDelete = await apiGet(request, tenant.token, '/catalogue?kind=public_pricing');
    expect(afterDelete.body.some((item: any) => item.sourceId === id), 'deleted source is pruned').toBe(false);
    const publicAfterDelete = await apiGet(request, undefined, `/public/content/pricing?companyId=${COMPANY_ID}`);
    expect(publicAfterDelete.body.data.some((plan: any) => String(plan._id) === id)).toBe(false);

    // Global kinds remain projected after pruning.
    const all = await apiGet(request, tenant.token, '/catalogue');
    const kinds = new Set((all.body ?? []).map((item: any) => item.kind));
    expect(kinds.has('saas_plan')).toBe(true);
    expect(kinds.has('public_pricing')).toBe(true);
  });

  test('public CaaS plans read the projection and follow create/update/delete', async ({ request }) => {
    const tenant = await loginAs(request, 'tenant');
    const token = uniqueToken('e2e-caas');

    const created = await apiPost(request, tenant.token, '/content/caas-plans', {
      name: `E2E CaaS ${token}`,
      description: 'Projection CaaS plan',
      monthlyPrice: 24999,
      termMonths: 12,
      kmPerMonth: 1500,
      deposit: 10000,
      features: ['Insurance', 'Swap'],
      badge: 'E2E',
      order: 97,
      active: true,
    });
    expect(created.status, JSON.stringify(created.body).slice(0, 300)).toBe(201);
    const id = String(created.body.data?._id ?? created.body._id);
    await apiPost(request, tenant.token, '/catalogue/rebuild', {});

    const pub = await apiGet(request, undefined, `/public/content/caas-plans?companyId=${COMPANY_ID}`);
    const plan = pub.body.data.find((row: any) => String(row._id) === id);
    expect(plan, 'public CaaS plan from projection').toBeTruthy();
    expect(Number(plan.monthlyPrice)).toBe(24999);
    expect(Number(plan.termMonths)).toBe(12);
    expect(Number(plan.kmPerMonth)).toBe(1500);
    expect(Number(plan.deposit)).toBe(10000);

    await apiPatch(request, tenant.token, `/content/caas-plans/${id}`, { monthlyPrice: 25999 });
    await apiPost(request, tenant.token, '/catalogue/rebuild', {});
    const updated = await apiGet(request, undefined, `/public/content/caas-plans?companyId=${COMPANY_ID}`);
    expect(Number(updated.body.data.find((row: any) => String(row._id) === id)?.monthlyPrice)).toBe(25999);

    await apiDelete(request, tenant.token, `/content/caas-plans/${id}`);
    await apiPost(request, tenant.token, '/catalogue/rebuild', {});
    const afterDelete = await apiGet(request, undefined, `/public/content/caas-plans?companyId=${COMPANY_ID}`);
    expect(afterDelete.body.data.some((row: any) => String(row._id) === id)).toBe(false);
  });

  test('public offers read the tenant-offer projection and stop when inactive', async ({ request }) => {
    const tenant = await loginAs(request, 'tenant');
    const token = uniqueToken('e2e-offer');

    const created = await apiPost(request, tenant.token, '/offers', {
      title: `E2E Offer ${token}`,
      description: 'Projection offer',
      discount: { percent: 15 },
      eligibility: { minDays: 2 },
      validTo: new Date(Date.now() + 7 * 86400000).toISOString(),
    });
    expect(created.status, JSON.stringify(created.body).slice(0, 300)).toBe(201);
    const id = String(created.body._id ?? created.body.data?._id);
    await apiPost(request, tenant.token, '/catalogue/rebuild', {});

    const pub = await apiGet(request, undefined, `/public/offers?companyId=${COMPANY_ID}`);
    const offer = (pub.body?.data ?? pub.body ?? []).find((row: any) => String(row._id) === id);
    expect(offer, 'public offer from projection').toBeTruthy();
    expect(offer.title).toContain('E2E Offer');
    expect(offer.discount).toMatchObject({ percent: 15 });

    await apiPatch(request, tenant.token, `/offers/${id}`, { status: 'inactive' });
    await apiPost(request, tenant.token, '/catalogue/rebuild', {});
    const after = await apiGet(request, undefined, `/public/offers?companyId=${COMPANY_ID}`);
    expect((after.body?.data ?? after.body ?? []).some((row: any) => String(row._id) === id)).toBe(false);
  });
});
