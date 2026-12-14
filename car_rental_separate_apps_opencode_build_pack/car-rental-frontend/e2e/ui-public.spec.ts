import { test, expect } from '@playwright/test';
import { COMPANY_ID, apiDelete, apiGet, loginAs, randomPhone, uniqueToken } from './helpers';
import { expectNoBrokenImages, expectNoHorizontalOverflow } from './helpers/ui';

test.describe('Public website · pages, interactions and forms', () => {
  test('home renders the booking experience and interactive matcher', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('h1')).toContainText('Drive the');
    await expect(page.locator('.pub-quick-book')).toBeVisible();
    await expect(page.locator('.pub-match')).toBeVisible();
    await expect(page.locator('.pub-journey')).toBeVisible();
    await expect(page.locator('.pub-form-card')).toBeVisible();
    await expect(page.locator('main section')).toHaveCount(16);
    await expectNoHorizontalOverflow(page, 'home');
    await expectNoBrokenImages(page, 'home');

    await page.getByRole('button', { name: /family & outstation/i }).click();
    await expect(page.locator('.pub-match-copy h3')).toHaveText('Toyota Fortuner');
  });

  test('quick booking bar pre-fills the contact form', async ({ page }) => {
    await page.goto('/');
    const bar = page.locator('.pub-quick-book');
    const selects = bar.locator('select');
    const travelDate = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
    await selects.nth(0).selectOption('Bengaluru');
    await bar.locator('input[type="date"]').fill(travelDate);
    await selects.nth(1).selectOption('With chauffeur');
    await bar.getByRole('button', { name: /check availability/i }).click();
    await page.waitForURL(/\/contact\?/);

    const form = page.locator('.pub-form-card').first();
    await expect(form.locator('input[placeholder*="Airport"]')).toHaveValue('Bengaluru');
    await expect(form.locator('input[type="date"]').first()).toHaveValue(travelDate);
    await expect(form.locator('select').first()).toHaveValue('With chauffeur');
  });

  test('fleet card opens a detail page with mode selection and pre-filled form', async ({ page }) => {
    await page.goto('/fleet');
    await page.locator('a[href="/fleet/mercedes-s-class"]').first().click();
    await page.waitForURL(/\/fleet\/mercedes-s-class/);
    await expect(page.locator('h1')).toHaveText('Mercedes-Benz S-Class');

    const before = await page.locator('.pub-vehicle-price').innerText();
    await page.getByRole('button', { name: /with chauffeur/i }).click();
    await expect(page.locator('.pub-vehicle-price')).not.toHaveText(before);
    await expect(page.locator('.pub-form-card .pub-selected-vehicle strong')).toHaveText(
      'Mercedes-Benz S-Class',
    );
    await expect(page.locator('.pub-form-card select').first()).toHaveValue('With chauffeur');
    await expect(page.locator('main section')).toHaveCount(12);
  });

  test('public lead form creates a CRM lead with page source', async ({ page, request }) => {
    const token = uniqueToken('e2e-ui-lead');
    const email = `${token}@example.com`;
    const phone = randomPhone();
    await page.goto('/contact');
    const form = page.locator('.pub-form-card').first();
    await form.locator('input[placeholder*="Ananya"]').fill('E2E UI Lead');
    await form.locator('input[placeholder*="98765"]').fill(phone);
    await form.locator('input[placeholder*="you@company"]').fill(email);
    const date = new Date();
    date.setDate(date.getDate() + 4);
    await form.locator('input[type="date"]').first().fill(date.toISOString().slice(0, 10));
    await form.getByRole('button', { name: /get my quote/i }).click();
    await expect(form).toContainText('Request received');

    const tenant = await loginAs(request, 'tenant');
    const leads = await apiGet(request, tenant.token, `/leads?limit=25&q=${encodeURIComponent(email)}`);
    expect(leads.status).toBe(200);
    const row = leads.body.data.find((lead: any) => lead.email === email);
    expect(row).toBeTruthy();
    expect(row.source).toBe('website:contact');
  });

  test('newsletter form reaches the admin subscriber list', async ({ page, request }) => {
    const email = `${uniqueToken('e2e-ui-news')}@example.com`;
    await page.addInitScript(() => {
      localStorage.setItem(
        'wh-cookie-consent-v1',
        JSON.stringify({
          necessary: true,
          analytics: false,
          marketing: false,
          savedAt: new Date().toISOString(),
          policyVersion: '2026-11-06',
        }),
      );
    });
    await page.goto('/');
    await page.locator('#pub-newsletter-email').fill(email);
    await page.getByRole('button', { name: /subscribe/i }).click();
    await expect(page.locator('.pub-newsletter-message')).toContainText('You are on the list');

    const tenant = await loginAs(request, 'tenant');
    const list = await apiGet(request, tenant.token, '/content/newsletter');
    const row = list.body.data.find((item: any) => item.email === email);
    expect(row).toBeTruthy();
    await apiDelete(request, tenant.token, `/content/newsletter/${row._id}`);
  });

  test('cookie consent saves a preference and can be reopened', async ({ page }) => {
    await page.goto('/');
    const banner = page.locator('.pub-cookie');
    await expect(banner).toBeVisible();
    await banner.getByRole('button', { name: /accept all/i }).click();
    await expect(banner).toBeHidden();
    const consent = await page.evaluate(() => localStorage.getItem('wh-cookie-consent-v1'));
    expect(consent).toContain('"necessary":true');

    await page.getByRole('button', { name: 'Cookie settings' }).first().click();
    await expect(page.locator('.pub-cookie')).toBeVisible();
    await expect(page.locator('.pub-cookie-options')).toBeVisible();
  });

  test('CaaS page has a live plan selector and plan cards', async ({ page }) => {
    await page.goto('/caas');
    await expect(page.locator('h1')).toContainText('Without the ownership');
    const tabs = page.locator('.pub-caas-plan-tabs button');
    await expect(tabs.first()).toBeVisible();
    const before = await page.locator('.pub-caas-price').innerText();
    await tabs.nth(0).click();
    await expect(page.locator('.pub-caas-price')).not.toHaveText(before);
    await expect(page.locator('.pub-caas-plan')).toHaveCount(3);
    await expect(page.locator('.pub-caas-plan').first()).toContainText('₹');
  });

  test('premium hero and marquee render on every marketing page', async ({ page }) => {
    const routes = ['/services', '/fleet', '/pricing', '/about', '/contact', '/faq', '/saas', '/caas', '/blog', '/privacy-policy'];
    for (const route of routes) {
      await page.goto(route);
      await expect(page.locator('h1'), `${route} h1`).toBeVisible();
      await expect(page.locator('.pub-premium-marquee'), `${route} marquee`).toBeVisible();
      if (route === '/caas') {
        await expect(page.locator('.pub-caas-hero')).toBeVisible();
      }
      await expectNoHorizontalOverflow(page, route);
      await expectNoBrokenImages(page, route);
    }
  });

  test('all public routes render at desktop width', async ({ page }) => {
    const routes = [
      '/',
      '/services',
      '/fleet',
      '/fleet/toyota-fortuner',
      '/pricing',
      '/about',
      '/contact',
      '/faq',
      '/saas',
      '/caas',
      '/blog',
      '/privacy-policy',
      '/terms-and-conditions',
      '/refund-cancellation-policy',
      '/data-protection-policy',
      '/cookie-policy',
    ];
    for (const route of routes) {
      await page.goto(route);
      await expect(page.locator('h1')).toBeVisible();
      await expectNoHorizontalOverflow(page, route);
      await expectNoBrokenImages(page, route);
    }
  });

  test('CaaS page shows an explicit error state when the plans API fails', async ({ page }) => {
    await page.route('**/public/content/caas-plans**', (route) =>
      route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ success: false, message: 'plans unavailable' }),
      }),
    );

    await page.goto('/caas');

    const alert = page.getByRole('alert').first();
    await expect(alert).toBeVisible();
    await expect(alert).toContainText(/could not be loaded|unavailable/i);
    await expect(page.getByRole('button', { name: /retry/i }).first()).toBeVisible();
    await expect(page.locator('.pub-caas-price')).toContainText('Unavailable');
  });
});
