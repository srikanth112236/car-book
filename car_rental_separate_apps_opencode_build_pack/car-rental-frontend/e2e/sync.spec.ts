import { test, expect } from '@playwright/test';
import {
  COMPANY_ID,
  PUBLIC_API_KEY,
  apiDelete,
  apiGet,
  apiPatch,
  apiPost,
  loginAs,
  uniqueToken,
} from './helpers';

test.describe('Cross-role data synchronisation', () => {
  test('admin pricing update appears on the public pricing page', async ({ page, request }) => {
    const tenant = await loginAs(request, 'tenant');
    const list = await apiGet(request, tenant.token, '/content/pricing');
    const plan = list.body.data.find((item: any) => item.slug === 'city');
    expect(plan).toBeTruthy();

    const original = plan.price;
    const updated = original + 123;
    try {
      const patch = await apiPatch(request, tenant.token, `/content/pricing/${plan._id}`, {
        price: updated,
      });
      expect(patch.status).toBe(200);

      await page.goto('/pricing');
      const card = page.locator('.pub-plan').filter({ hasText: 'City' }).first();
      await expect(card).toContainText(`₹${updated.toLocaleString('en-IN')}`);
    } finally {
      await apiPatch(request, tenant.token, `/content/pricing/${plan._id}`, { price: original });
    }
  });

  test('published admin article appears on the public blog', async ({ page, request }) => {
    const tenant = await loginAs(request, 'tenant');
    const token = uniqueToken('e2e-sync-blog');
    const title = `E2E public sync ${token}`;
    const created = await apiPost(request, tenant.token, '/content/blogs', {
      title,
      slug: token,
      excerpt: 'E2E cross-role sync',
      content: '## Sync\n\nVisible on the public site.',
      category: 'E2E',
      status: 'published',
      tags: ['e2e'],
    });
    expect(created.status).toBe(201);
    const id = created.body.data._id;

    try {
      await page.goto('/blog');
      await expect(page.locator('main')).toContainText(title, { timeout: 15_000 });
      await page.goto(`/blog/${token}`);
      await expect(page.locator('h1')).toContainText(title);
    } finally {
      await apiDelete(request, tenant.token, `/content/blogs/${id}`);
    }
  });

  test('website lead appears in the signed-in customer portal track snapshot', async ({ request }) => {
    const customer = await loginAs(request, 'customer');
    const token = uniqueToken('e2e-portal-sync');
    const email = `${token}@example.com`;
    const phone = '9876509900';

    const created = await apiPost(
      request,
      undefined,
      `/public/leads?companyId=${COMPANY_ID}`,
      {
        name: 'E2E Portal Sync',
        phone,
        email: customer.user.email,
        travelDate: new Date(Date.now() + 4 * 86400000).toISOString().slice(0, 10),
        tripType: 'Self-drive',
        source: 'playwright-portal-sync',
        notes: `E2E portal sync ${email}`,
      },
      { 'x-api-key': PUBLIC_API_KEY },
    );
    expect(created.status).toBe(201);

    const track = await apiPost(request, customer.token, '/public/track', {
      phone: customer.user.email,
      companyId: COMPANY_ID,
    });
    expect([200, 201]).toContain(track.status);
    const lead = (track.body.leads ?? []).find((item: any) => item.email === customer.user.email);
    expect(lead, 'public lead should be visible through the owner customer portal').toBeTruthy();
  });

  test('tenant and platform views expose consistent tenant identity', async ({ request }) => {
    const tenant = await loginAs(request, 'tenant');
    const platform = await loginAs(request, 'platform');

    const settings = await apiGet(request, tenant.token, '/settings');
    expect(settings.status).toBe(200);
    const companyName = settings.body?.data?.companyName ?? settings.body?.companyName;
    expect(companyName).toBeTruthy();

    const tenants = await apiGet(request, platform.token, '/superadmin/tenants');
    const rows = Array.isArray(tenants.body) ? tenants.body : tenants.body?.value ?? tenants.body?.data ?? [];
    const demo = rows.find((row: any) => row.companyId === COMPANY_ID);
    expect(demo).toBeTruthy();
    expect(demo.name).toContain('Demo City Rentals');
    expect(companyName).toContain('Demo City Rentals');
  });
});
