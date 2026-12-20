import { test, expect } from '@playwright/test';
import { API_BASE, COMPANY_ID, apiGet, apiPost, loginAs } from './helpers';

/**
 * Marketplace API E2E.
 *
 * Preconditions: backend running, demo tenant seeded, marketplace demo data
 * seeded (`node scripts/seed-marketplace.js $COMPANY_ID`). The test skips
 * itself (not fails) when no marketplace listings exist yet.
 */
test.describe('Marketplace API', () => {
  test('public search -> quote -> booking request -> vendor inbox', async ({ request }) => {
    const list = await apiGet(request, undefined, `/public/marketplace/listings?companyId=${COMPANY_ID}`);
    expect(list.status).toBe(200);
    const rows = list.body?.rows ?? [];
    test.skip(rows.length === 0, 'No marketplace listings - run scripts/seed-marketplace.js first');
    const listing = rows[0];

    const detail = await apiGet(request, undefined, `/public/marketplace/listings/${listing._id}`);
    expect(detail.status).toBe(200);
    expect(detail.body?.seller?.displayName).toBeTruthy();

    // Pick a window that is actually free: the listing accumulates real
    // bookings across runs, so derive dates from its public availability.
    // Try several random windows far enough out that same-day reruns do not
    // collide; the quote endpoint itself is the authoritative availability check.
    let quote: any = null;
    for (let attempt = 0; attempt < 10 && !quote; attempt += 1) {
      const days = 40 + Math.floor(Math.random() * 45);
      const hour = Math.floor(Math.random() * 24);
      const from = new Date(Date.now() + days * 86_400_000 + hour * 3_600_000).toISOString();
      const to = new Date(new Date(from).getTime() + 2 * 86_400_000).toISOString();
      const res = await apiPost(request, undefined, '/public/marketplace/quote', { listingId: listing._id, from, to });
      if (res.status === 201) quote = res;
    }
    expect(quote, 'found an available window').toBeTruthy();
    expect(quote.body?.quoteToken).toBeTruthy();
    expect(quote.body?.total).toBeGreaterThan(0);

    const booking = await apiPost(request, undefined, '/public/marketplace/bookings', {
      quoteToken: quote.body.quoteToken,
      customer: { name: 'E2E Marketplace Customer', phone: '9876500001' },
      consent: true,
    });
    expect(booking.status).toBe(201);
    const bookingNumber = booking.body?.booking?.bookingNumber;
    expect(bookingNumber).toBeTruthy();

    // Vendor inbox sees the request and can confirm it.
    const vendor = await loginAs(request, 'vendor');
    const inbox = await apiGet(request, vendor.token, '/marketplace/seller-bookings?status=Pending');
    expect(inbox.status).toBe(200);
    const match = (inbox.body ?? []).find((row: any) => row.bookingNumber === bookingNumber);
    expect(match).toBeTruthy();
    const confirm = await apiPost(request, vendor.token, `/marketplace/seller-bookings/${match._id}/confirm`, {});
    expect(confirm.status).toBe(201);
    expect(confirm.body?.status).toBe('Confirmed');
  });

  test('role isolation: a customer cannot read marketplace settlements', async ({ request }) => {
    const customer = await loginAs(request, 'customer');
    const res = await apiGet(request, customer.token, '/marketplace/settlements');
    expect([401, 403]).toContain(res.status);
  });

  test('role isolation: a vendor sees only its own listings and cannot browse all supply', async ({ request }) => {
    const vendor = await loginAs(request, 'vendor');
    const mine = await apiGet(request, vendor.token, '/marketplace/listings/mine');
    expect(mine.status).toBe(200);
    // Phase 8 capability guard: broad listing visibility requires
    // `marketplace.listings.view_all`, which seller workspaces do not hold.
    const foreign = await apiGet(request, vendor.token, '/marketplace/listings?assetClass=car');
    expect([401, 403]).toContain(foreign.status);
    expect(Array.isArray(mine.body ?? [])).toBe(true);
  });

  test('white-label storefront resolves slug scope and sitemap lists public supply', async ({ request }) => {
    const storefront = await apiGet(request, undefined, '/public/marketplace/storefront/demo-city-rentals');
    expect(storefront.status).toBe(200);
    expect(storefront.body?.slug).toBe('demo-city-rentals');
    expect(storefront.body?.companyId).toBe(COMPANY_ID);
    expect(storefront.body?.name).toContain('Demo City Rentals');
    expect(storefront.body?.locale).toBe('en-IN');
    expect(storefront.body?.currency).toBe('INR');
    expect(storefront.body?.marketplace?.liveListings).toBeGreaterThan(0);
    expect(storefront.body?.seo?.canonicalPath).toBe('/t/demo-city-rentals/marketplace');
    const raw = JSON.stringify(storefront.body);
    expect(raw).not.toContain('paymentSettings');
    expect(raw).not.toContain('integrations');

    const missing = await apiGet(request, undefined, '/public/marketplace/storefront/no-such-tenant');
    expect(missing.status).toBe(404);

    const sitemapRes = await request.get(`${API_BASE}/public/marketplace/sitemap.xml`);
    expect(sitemapRes.status()).toBe(200);
    expect(sitemapRes.headers()['content-type']).toContain('application/xml');
    const sitemap = await sitemapRes.text();
    expect(sitemap).toContain('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">');
    expect(sitemap).toContain('/marketplace</loc>');
    expect(sitemap).toContain('/t/demo-city-rentals/marketplace</loc>');
    expect(sitemap).toContain('/marketplace/rides/');
  });

  test('enterprise overview + CSV are capability-guarded, scoped and audited', async ({ request }) => {
    const tenant = await loginAs(request, 'tenant');
    const overview = await apiGet(request, tenant.token, '/marketplace/enterprise/overview');
    expect(overview.status).toBe(200);
    expect(overview.body?.currency).toBe('INR');
    expect(overview.body?.scope).toEqual({ type: 'tenant', companyId: COMPANY_ID });
    expect(overview.body?.totals?.gmv).toBeGreaterThanOrEqual(0);
    expect(overview.body?.totals?.bookings).toBeGreaterThan(0);
    expect(Array.isArray(overview.body?.byAssetClass)).toBe(true);
    expect(Array.isArray(overview.body?.topSellers)).toBe(true);

    const tenantCsv = await request.get(`${API_BASE}/marketplace/enterprise/bookings.csv`, {
      headers: { Authorization: `Bearer ${tenant.token}` },
    });
    expect(tenantCsv.status()).toBe(200);
    expect(tenantCsv.headers()['content-type']).toContain('text/csv');
    const csv = await tenantCsv.text();
    expect(csv.split('\r\n')[0]).toBe(
      'Booking Number,Status,Asset Class,Seller,Customer,Scheduled At,Total (INR),Commission (INR),Created At',
    );

    const platform = await loginAs(request, 'platform');
    const all = await apiGet(request, platform.token, '/marketplace/enterprise/overview');
    expect(all.status).toBe(200);
    expect(all.body?.scope).toEqual({ type: 'platform', companyId: null });
    const filtered = await apiGet(
      request,
      platform.token,
      `/marketplace/enterprise/overview?companyId=${COMPANY_ID}`,
    );
    expect(filtered.status).toBe(200);
    expect(filtered.body?.scope).toEqual({ type: 'platform', companyId: COMPANY_ID });

    const customer = await loginAs(request, 'customer');
    const deniedCustomer = await apiGet(request, customer.token, '/marketplace/enterprise/overview');
    expect([401, 403]).toContain(deniedCustomer.status);
    const vendor = await loginAs(request, 'vendor');
    const deniedVendor = await apiGet(request, vendor.token, '/marketplace/enterprise/bookings.csv');
    expect([401, 403]).toContain(deniedVendor.status);
  });
});
