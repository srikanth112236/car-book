import { test, expect } from '@playwright/test';
import { expectNoBrokenImages, expectNoHorizontalOverflow } from './helpers/ui';

const ROUTES = [
  '/',
  '/services',
  '/fleet',
  '/fleet/mercedes-s-class',
  '/pricing',
  '/about',
  '/contact',
  '/faq',
  '/saas',
  '/caas',
  '/blog',
  '/privacy-policy',
];

test.describe('Public website · responsive layouts', () => {
  test('mobile 390px: navigation, pages and overflow', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    await expect(page.locator('h1')).toBeVisible();
    await expect(page.locator('.pub-burger')).toBeVisible();
    await expect(page.locator('.pub-nav-links')).toBeHidden();

    await page.locator('.pub-burger').click();
    await expect(page.locator('.pub-mobile-menu')).toBeVisible();
    await page.locator('.pub-mobile-menu').getByRole('link', { name: 'Pricing' }).click();
    await page.waitForURL(/\/pricing/);

    for (const route of ROUTES) {
      await page.goto(route);
      await expect(page.locator('h1')).toBeVisible();
      await expectNoHorizontalOverflow(page, `mobile ${route}`);
      await expectNoBrokenImages(page, `mobile ${route}`);
    }
  });

  test('tablet 768px: pages remain within the viewport', async ({ page }) => {
    await page.setViewportSize({ width: 768, height: 1024 });
    for (const route of ROUTES) {
      await page.goto(route);
      await expect(page.locator('h1')).toBeVisible();
      await expectNoHorizontalOverflow(page, `tablet ${route}`);
      await expectNoBrokenImages(page, `tablet ${route}`);
    }
  });

  test('desktop 1440px: navigation and pages remain within the viewport', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');
    await expect(page.locator('.pub-nav-links')).toBeVisible();
    for (const route of ROUTES) {
      await page.goto(route);
      await expect(page.locator('h1')).toBeVisible();
      await expectNoHorizontalOverflow(page, `desktop ${route}`);
      await expectNoBrokenImages(page, `desktop ${route}`);
    }
  });
});
