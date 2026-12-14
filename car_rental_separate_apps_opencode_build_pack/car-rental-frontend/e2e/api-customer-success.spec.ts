import { test, expect } from '@playwright/test';
import { apiDelete, apiGet, apiPost, loginAs, uniqueToken } from './helpers';

test.describe.configure({ timeout: 120_000 });

test.describe('Customer success (M12)', () => {
  test('scores a customer, captures churn and exposes the win-back audience', async ({ request }) => {
    const tenant = await loginAs(request, 'tenant');
    const token = uniqueToken('e2e-cs');
    const phone = `9${String(Date.now()).slice(-9)}`;

    const created = await apiPost(request, tenant.token, '/customers', {
      name: `E2E Success ${token}`,
      phone,
      email: `${token}@example.com`,
    });
    expect(created.status, JSON.stringify(created.body).slice(0, 300)).toBe(201);
    const id = String(created.body._id ?? created.body.data?._id);

    const recomputed = await apiPost(request, tenant.token, `/customers/success/recompute?customerId=${id}`, {});
    expect(recomputed.status, JSON.stringify(recomputed.body).slice(0, 300)).toBeLessThan(400);
    expect(recomputed.body.customer.healthBand).toBe('at-risk');
    expect(recomputed.body.customer.healthScore).toBeGreaterThanOrEqual(0);
    expect(Array.isArray(recomputed.body.history)).toBe(true);

    const queue = await apiGet(request, tenant.token, `/customers/success?search=${encodeURIComponent(token)}`);
    expect(queue.status).toBe(200);
    const row = queue.body.data.find((c: any) => String(c._id) === id);
    expect(row, 'customer appears in the success queue').toBeTruthy();
    expect(row.healthBand).toBe('at-risk');

    const summaryBefore = await apiGet(request, tenant.token, '/customers/success/summary');
    expect(summaryBefore.status).toBe(200);

    const campaign = await apiPost(request, tenant.token, '/customers/success/campaign', {
      segment: 'at-risk',
      title: `E2E Win-back ${token}`,
      subject: 'A reason to come back',
      htmlContent: `<p>Hello {{customer_name}}, use {{discount_code}} for {{discount_value}} off.</p>`,
      discountCode: `CS${token.replace(/[^A-Z0-9]/gi, '').toUpperCase().slice(-8) || 'BACK10'}`,
      discountType: 'percentage',
      discountValue: 10,
    });
    expect(campaign.status, JSON.stringify(campaign.body).slice(0, 300)).toBeLessThan(400);
    expect(campaign.body.segment).toBe('at-risk');
    expect(Number(campaign.body.recipientCount)).toBeGreaterThanOrEqual(1);

    const churn = await apiPost(request, tenant.token, `/customers/${id}/churn`, {
      reason: 'price',
      note: 'E2E found a cheaper option',
    });
    expect(churn.status, JSON.stringify(churn.body).slice(0, 300)).toBe(201);
    expect(churn.body.churnReason).toBe('price');

    const afterChurn = await apiGet(request, tenant.token, `/customers/success?search=${encodeURIComponent(token)}`);
    const churnedRow = afterChurn.body.data.find((c: any) => String(c._id) === id);
    expect(churnedRow.healthBand).toBe('churned');

    const summaryAfter = await apiGet(request, tenant.token, '/customers/success/summary');
    expect(summaryAfter.body.churned).toBeGreaterThanOrEqual(1);

    const audience = await apiGet(request, tenant.token, '/customers/success/audience?segment=win-back');
    expect(audience.status).toBe(200);
    const ids = audience.body.customers.map((c: any) => String(c._id));
    expect(ids).toContain(id);
    expect(new Set(ids).size).toBe(ids.length);

    const invalidChurn = await apiPost(request, tenant.token, `/customers/${id}/churn`, { reason: 'not-a-reason' });
    expect(invalidChurn.status).toBe(400);

    const cleared = await apiDelete(request, tenant.token, `/customers/${id}/churn`);
    expect(cleared.status).toBe(200);

    await apiDelete(request, tenant.token, `/customers/${id}`);
  });
});
