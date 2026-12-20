import { test, expect } from '@playwright/test';
import { COMPANY_ID, apiGet, apiPost } from './helpers';
import { staffGoto, staffLogin } from './helpers/ui';

/**
 * Phase 9 — Global & enterprise readiness UI coverage:
 * display-only FX across marketplace surfaces, white-label tenant storefront
 * branding/SEO, and the enterprise report + CSV export console.
 */
test.describe.configure({ timeout: 240_000 });

test.describe('Marketplace global & enterprise readiness', () => {
  test('public marketplace and listing detail show indicative FX conversion with settlement disclosure', async ({ page, request }) => {
    const list = await apiGet(request, undefined, `/public/marketplace/listings?companyId=${COMPANY_ID}`);
    expect(list.status).toBe(200);
    expect(list.body.rows.length).toBeGreaterThan(0);

    await page.goto('/marketplace', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: /rent from verified partners/i })).toBeVisible();

    await expect(page.getByTestId('locale-currency-controls').first()).toBeVisible({ timeout: 20_000 });
    await page.getByTestId('currency-select').first().selectOption('USD');
    await page.waitForLoadState('domcontentloaded');
    await expect(page.getByTestId('currency-select').first()).toHaveValue('USD', { timeout: 20_000 });

    const fxNote = page.getByTestId('fx-indicative-note').first();
    await expect(fxNote).toBeVisible({ timeout: 20_000 });
    await expect(fxNote).toContainText('Indicative display conversion in USD');
    await expect(fxNote).toContainText('Settlement and payment are in INR');

    const card = page.locator('[data-listing-card]').first();
    await expect(card).toContainText('$');
    await expect(card).not.toContainText('₹');

    await page.goto(`/marketplace/${list.body.rows[0]._id}`, { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('fx-indicative-note').first()).toBeVisible({ timeout: 20_000 });
    await expect(page.locator('.mk-root')).toContainText('$');
  });

  test('white-label tenant storefront renders branding, SEO metadata and tenant-scoped links', async ({ page }) => {
    await page.goto('/t/demo-city-rentals/marketplace', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: /rent from verified partners/i })).toBeVisible({ timeout: 20_000 });

    const banner = page.getByTestId('storefront-banner');
    await expect(banner).toBeVisible({ timeout: 20_000 });
    await expect(banner).toContainText('Verified tenant storefront');
    await expect(banner).toContainText('Demo City Rentals');
    await expect(page.locator('.pub-nav .pub-logo')).toContainText('Demo City Rentals');

    await expect(page).toHaveTitle(/Demo City Rentals & Mobility — Verified vehicle marketplace/, { timeout: 20_000 });
    const canonical = page.locator('link[rel="canonical"]');
    await expect(canonical).toHaveAttribute('href', /\/t\/demo-city-rentals\/marketplace$/, { timeout: 20_000 });
    const jsonLd = await page.locator('#wh-storefront-jsonld').textContent();
    expect(jsonLd).toBeTruthy();
    const parsed = JSON.parse(jsonLd || '{}');
    expect(parsed['@type']).toBe('AutoRental');
    expect(parsed.name).toContain('Demo City Rentals');

    const listingLink = page.locator('[data-listing-card] a[aria-label^="View "]').first();
    await listingLink.click();
    await expect(page).toHaveURL(/\/t\/demo-city-rentals\/marketplace\/[^/]+$/, { timeout: 20_000 });
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 20_000 });

    const backLink = page.locator('.mk-root').getByRole('link', { name: /Marketplace/ }).first();
    await backLink.click();
    await expect(page).toHaveURL(/\/t\/demo-city-rentals\/marketplace$/, { timeout: 20_000 });
  });

  test('guest booking tracker converts totals to display currency and discloses settlement', async ({ page, request }) => {
    const list = await apiGet(request, undefined, `/public/marketplace/listings?companyId=${COMPANY_ID}`);
    expect(list.status).toBe(200);
    const listing = list.body.rows[0];
    let quote: any = null;
    for (let attempt = 0; attempt < 25 && !quote; attempt += 1) {
      const startDays = 40 + Math.floor(Math.random() * 640);
      const from = new Date(Date.now() + startDays * 86_400_000).toISOString();
      const to = new Date(new Date(from).getTime() + 86_400_000).toISOString();
      const res = await apiPost(request, undefined, '/public/marketplace/quote', { listingId: listing._id, from, to });
      if (res.status === 201) quote = res;
      else if (res.status === 429) await page.waitForTimeout(2_500);
    }
    expect(quote?.status).toBe(201);
    const phone = '9876500123';
    const created = await apiPost(request, undefined, '/public/marketplace/bookings', {
      quoteToken: quote.body.quoteToken,
      customer: { name: 'Global FX Customer', phone },
      consent: true,
    });
    expect(created.status).toBe(201);
    const bookingNumber = created.body.booking.bookingNumber;

    await page.goto(`/marketplace/booking?bookingNumber=${encodeURIComponent(bookingNumber)}&phone=${phone}`, {
      waitUntil: 'domcontentloaded',
    });
    await expect(page.getByTestId('booking-total')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('booking-total')).toContainText('₹');

    await expect(page.getByTestId('locale-currency-controls').first()).toBeVisible({ timeout: 20_000 });
    await page.getByTestId('currency-select').first().selectOption('USD');
    await page.waitForLoadState('domcontentloaded');
    await expect(page.getByTestId('currency-select').first()).toHaveValue('USD', { timeout: 20_000 });

    await expect(page.getByTestId('booking-total')).toContainText('$', { timeout: 20_000 });
    await expect(page.getByTestId('booking-total')).not.toContainText('₹');
    const fxNote = page.locator('[data-testid="booking-detail"] [data-testid="fx-indicative-note"]');
    await expect(fxNote).toBeVisible();
    await expect(fxNote).toContainText('Settlement and payment are in INR');
  });

  test('tenant admin opens the enterprise report and downloads a settlement-currency CSV', async ({ page }) => {
    await staffLogin(page, 'tenant');
    await staffGoto(page, 'tenant', '/admin/marketplace/report');
    const root = page.getByTestId('marketplace-enterprise-page');
    await expect(root).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole('heading', { name: 'Marketplace enterprise report' })).toBeVisible();
    await expect(root).toContainText('Tenant scope', { timeout: 20_000 });
    await expect(root).toContainText('comp_demo_seed01');
    await expect(root).toContainText(/GMV/i);
    await expect(root).toContainText(/Top sellers by GMV/i);
    await expect(root.getByTestId('marketplace-company-filter')).toHaveCount(0);

    const downloadPromise = page.waitForEvent('download', { timeout: 30_000 });
    await root.getByTestId('marketplace-export-csv').click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/^marketplace-bookings-comp_demo_seed01-\d{4}-\d{2}-\d{2}\.csv$/);
    await expect(root.getByRole('status')).toContainText(/CSV export downloaded/i, { timeout: 20_000 });
    await expect(page.locator('body')).not.toContainText('Something went wrong');
  });
});
