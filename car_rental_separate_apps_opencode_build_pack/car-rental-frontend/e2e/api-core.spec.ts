import { test, expect } from '@playwright/test';
import {
  COMPANY_ID,
  PUBLIC_API_KEY,
  apiDelete,
  apiGet,
  apiPatch,
  apiPost,
  loginAs,
  randomPhone,
  uniqueToken,
} from './helpers';

const publicHeaders = { 'x-api-key': PUBLIC_API_KEY };
const futureDate = () => {
  const d = new Date();
  d.setDate(d.getDate() + 4);
  return d.toISOString().slice(0, 10);
};

test.describe('API · core modules', () => {
  test('tenant admin can read every core module', async ({ request }) => {
    const tenant = await loginAs(request, 'tenant');
    const paths = [
      '/leads?limit=1',
      '/customers?limit=1',
      '/bookings?limit=1',
      '/vehicles?limit=1',
      '/drivers?limit=1',
      '/payments?limit=1',
      '/invoices?limit=1',
      '/expenses?limit=1',
      '/discounts',
      '/offers?active=false',
      '/notifications?limit=1',
      '/settings',
      '/branches',
      '/feature-flags',
      '/saas/my-subscription',
      '/saas/plans',
      '/content/blogs?limit=1',
      '/content/pricing',
      '/content/newsletter',
    ];

    for (const path of paths) {
      const result = await apiGet(request, tenant.token, path);
      expect(result.status, `${path} -> ${JSON.stringify(result.body)?.slice(0, 300)}`).toBe(200);
    }
  });

  test('report endpoints return real operational data', async ({ request }) => {
    const tenant = await loginAs(request, 'tenant');
    const reports = [
      '/reports/financial-summary?branchId=all',
      '/reports/vehicle-pnl?branchId=all&limit=5',
      '/reports/bookings?branchId=all',
      '/reports/revenue?branchId=all',
      '/reports/leads?branchId=all',
      '/reports/fleet-utilization?branchId=all',
    ];
    for (const path of reports) {
      const result = await apiGet(request, tenant.token, path);
      expect(result.status, `${path} -> ${JSON.stringify(result.body)?.slice(0, 300)}`).toBe(200);
    }

    const summary = await apiGet(request, tenant.token, '/reports/financial-summary?branchId=all');
    expect(summary.body.data).toBeTruthy();
    expect(typeof summary.body.data.mrr).toBe('number');
    expect(typeof summary.body.data.utilisationPct).toBe('number');
  });

  test('public content is tenant-scoped and published-only', async ({ request }) => {
    const pricing = await apiGet(request, undefined, `/public/content/pricing?companyId=${COMPANY_ID}`);
    expect(pricing.status).toBe(200);
    expect(Array.isArray(pricing.body.data)).toBe(true);
    expect(pricing.body.data.length).toBeGreaterThan(0);

    const blogs = await apiGet(request, undefined, `/public/content/blogs?companyId=${COMPANY_ID}&limit=20`);
    expect(blogs.status).toBe(200);
    expect(Array.isArray(blogs.body.data)).toBe(true);
    expect(blogs.body.data.length).toBeGreaterThan(0);

    const slug = blogs.body.data[0].slug;
    const detail = await apiGet(request, undefined, `/public/content/blogs/${slug}?companyId=${COMPANY_ID}`);
    expect(detail.status).toBe(200);
    expect(detail.body.data.slug).toBe(slug);
    expect(detail.body.data.status).toBe('published');
  });

  test('blog publish is visible publicly and delete removes it', async ({ request }) => {
    const tenant = await loginAs(request, 'tenant');
    const token = uniqueToken('e2e-blog');
    const created = await apiPost(request, tenant.token, '/content/blogs', {
      title: `E2E published post ${token}`,
      slug: token,
      excerpt: 'Automated E2E article',
      content: '## E2E\n\nThis article is created by the Playwright suite.',
      category: 'E2E',
      status: 'draft',
      tags: ['e2e'],
    });
    expect(created.status).toBe(201);
    const id = created.body.data._id;

    const before = await apiGet(request, undefined, `/public/content/blogs/${token}?companyId=${COMPANY_ID}`);
    expect(before.status).toBe(404);

    const published = await apiPatch(request, tenant.token, `/content/blogs/${id}/publish`, {});
    expect(published.status).toBe(200);
    expect(published.body.data.status).toBe('published');

    const after = await apiGet(request, undefined, `/public/content/blogs/${token}?companyId=${COMPANY_ID}`);
    expect(after.status).toBe(200);
    expect(after.body.data.title).toContain('E2E published post');

    const deleted = await apiDelete(request, tenant.token, `/content/blogs/${id}`);
    expect(deleted.status).toBe(200);

    const gone = await apiGet(request, undefined, `/public/content/blogs/${token}?companyId=${COMPANY_ID}`);
    expect(gone.status).toBe(404);
  });

  test('pricing plan CRUD syncs to the public pricing endpoint', async ({ request }) => {
    const tenant = await loginAs(request, 'tenant');
    const token = uniqueToken('e2e-plan');
    const created = await apiPost(request, tenant.token, '/content/pricing', {
      name: `E2E Plan ${token}`,
      description: 'Automated E2E plan',
      price: 4321,
      period: 'per day',
      features: ['Feature A', 'Feature B'],
      ctaLabel: 'Get a quote',
      ctaHref: '/contact',
      order: 99,
      active: true,
    });
    expect(created.status).toBe(201);
    const id = created.body.data._id;

    const publicList = await apiGet(request, undefined, `/public/content/pricing?companyId=${COMPANY_ID}`);
    expect(publicList.status).toBe(200);
    expect(publicList.body.data.some((plan: any) => plan._id === id)).toBe(true);

    const updated = await apiPatch(request, tenant.token, `/content/pricing/${id}`, { price: 5321 });
    expect(updated.status).toBe(200);
    const publicAfterUpdate = await apiGet(request, undefined, `/public/content/pricing?companyId=${COMPANY_ID}`);
    expect(publicAfterUpdate.body.data.find((plan: any) => plan._id === id)?.price).toBe(5321);

    const deleted = await apiDelete(request, tenant.token, `/content/pricing/${id}`);
    expect(deleted.status).toBe(200);
    const publicAfterDelete = await apiGet(request, undefined, `/public/content/pricing?companyId=${COMPANY_ID}`);
    expect(publicAfterDelete.body.data.some((plan: any) => plan._id === id)).toBe(false);
  });

  test('CaaS plan CRUD syncs to the public CaaS endpoint', async ({ request }) => {
    const tenant = await loginAs(request, 'tenant');
    const token = uniqueToken('e2e-caas');
    const created = await apiPost(request, tenant.token, '/content/caas-plans', {
      name: `E2E CaaS ${token}`,
      description: 'Automated CaaS plan',
      monthlyPrice: 24999,
      termMonths: 12,
      kmPerMonth: 1000,
      deposit: 25000,
      features: ['Insurance', 'Servicing'],
      vehicleClass: 'Car',
      active: true,
      order: 99,
    });
    expect(created.status).toBe(201);
    const id = created.body.data._id;

    const publicList = await apiGet(request, undefined, `/public/content/caas-plans?companyId=${COMPANY_ID}`);
    expect(publicList.status).toBe(200);
    expect(publicList.body.data.some((plan: any) => plan._id === id)).toBe(true);

    const updated = await apiPatch(request, tenant.token, `/content/caas-plans/${id}`, {
      monthlyPrice: 27999,
    });
    expect(updated.status).toBe(200);
    const afterUpdate = await apiGet(request, undefined, `/public/content/caas-plans?companyId=${COMPANY_ID}`);
    expect(afterUpdate.body.data.find((plan: any) => plan._id === id)?.monthlyPrice).toBe(27999);

    const deleted = await apiDelete(request, tenant.token, `/content/caas-plans/${id}`);
    expect(deleted.status).toBe(200);
    const afterDelete = await apiGet(request, undefined, `/public/content/caas-plans?companyId=${COMPANY_ID}`);
    expect(afterDelete.body.data.some((plan: any) => plan._id === id)).toBe(false);
  });

  test('expense record can be created, approved and deleted', async ({ request }) => {
    const tenant = await loginAs(request, 'tenant');
    const vehicles = await apiGet(request, tenant.token, '/vehicles?limit=1');
    const vehicleId = vehicles.body.data[0]._id;

    const created = await apiPost(request, tenant.token, '/expenses', {
      title: 'E2E expense',
      category: 'vehicle_servicing',
      amount: 1234,
      paymentMode: 'upi',
      vendorName: 'E2E Vendor',
      invoiceRef: uniqueToken('e2e-inv'),
      vehicleId,
      notes: 'Playwright expense',
    });
    expect(created.status).toBe(201);
    expect(created.body.data.expenseRef).toMatch(/^EXP-/);
    const id = created.body.data._id;

    // Creator = approver (tenant owner): self-approval requires an audited override reason.
    const approved = await apiPatch(request, tenant.token, `/expenses/${id}/approve`, { overrideReason: 'E2E owner approval' });
    expect(approved.status).toBe(200);
    expect(approved.body.data.status).toBe('Approved');

    const deleted = await apiDelete(request, tenant.token, `/expenses/${id}`);
    expect(deleted.status).toBe(200);
  });

  test('newsletter subscription reaches the admin list', async ({ request }) => {
    const tenant = await loginAs(request, 'tenant');
    const email = `${uniqueToken('e2e-news')}@example.com`;
    const subscribe = await apiPost(request, undefined, `/public/content/newsletter?companyId=${COMPANY_ID}`, {
      email,
      source: 'playwright',
    }, publicHeaders);
    expect(subscribe.status).toBe(201);

    const list = await apiGet(request, tenant.token, '/content/newsletter');
    expect(list.status).toBe(200);
    const row = list.body.data.find((item: any) => item.email === email);
    expect(row).toBeTruthy();

    const removed = await apiDelete(request, tenant.token, `/content/newsletter/${row._id}`);
    expect(removed.status).toBe(200);
  });

  test('public lead reaches the admin CRM with source and vehicle', async ({ request }) => {
    const tenant = await loginAs(request, 'tenant');
    const token = uniqueToken('e2e-lead');
    const phone = randomPhone();
    const payload = {
      name: `E2E Lead ${token}`,
      phone,
      email: `${token}@example.com`,
      pickup: 'Hyderabad',
      drop: 'Bengaluru',
      travelDate: futureDate(),
      passengers: 3,
      vehicleCategory: 'SUV',
      vehicleModel: 'Toyota Fortuner',
      tripType: 'Self-drive',
      source: 'playwright-e2e',
      notes: 'Automated E2E lead',
    };
    const created = await apiPost(
      request,
      undefined,
      `/public/leads?companyId=${COMPANY_ID}`,
      payload,
      publicHeaders,
    );
    expect(created.status).toBe(201);
    expect(created.body.success).toBe(true);
    expect(created.body.leadNumber).toBeTruthy();

    const leads = await apiGet(request, tenant.token, `/leads?limit=20&q=${encodeURIComponent(payload.email)}`);
    expect(leads.status).toBe(200);
    const row = leads.body.data.find((lead: any) => lead.email === payload.email);
    expect(row, 'public lead must appear in admin CRM').toBeTruthy();
    expect(row.source).toBe('website:playwright-e2e');
    expect(row.vehicleModel).toBe('Toyota Fortuner');
    expect(row.tripType).toBe('Self-drive');
  });

  test('invalid public lead is rejected by validation', async ({ request }) => {
    const bad = await apiPost(
      request,
      undefined,
      `/public/leads?companyId=${COMPANY_ID}`,
      { name: 'Bad Lead', phone: '123' },
      publicHeaders,
    );
    expect(bad.status).toBe(400);

    const badKey = await apiPost(
      request,
      undefined,
      `/public/leads?companyId=${COMPANY_ID}`,
      { name: 'Bad Key', phone: '9876543210' },
      { 'x-api-key': 'wrong-key' },
    );
    expect([401, 403]).toContain(badKey.status);
  });

  test('public booking rejects missing fields and unknown properties', async ({ request }) => {
    const withUnknown = await apiPost(request, undefined, '/public/booking', {
      vehicleId: '507f1f77bcf86cd799439011',
      customer: { name: 'E2E Guest', phone: '9876543210' },
      trip: { pickup: 'Koramangala' },
      consent: true,
      injected: 'not-allowed',
    });
    expect(withUnknown.status).toBe(400);
    expect(JSON.stringify(withUnknown.body)).toMatch(/injected/i);

    const missingCustomer = await apiPost(request, undefined, '/public/booking', {
      vehicleId: '507f1f77bcf86cd799439011',
      trip: { pickup: 'Koramangala' },
      consent: true,
    });
    expect(missingCustomer.status).toBe(400);
  });
});
