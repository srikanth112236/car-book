import { test, expect, type Page } from '@playwright/test';
import { customerLogin, staffLogin } from './helpers/ui';

/**
 * Phase 5 (mobile hardening): at phone width every app must have no horizontal
 * overflow and every interactive control must meet WCAG 2.5.8 (>=24px, AA).
 * Controls below the 44px AAA goal are collected and capped so the count can
 * only shrink.
 */
test.use({ viewport: { width: 390, height: 844 } });

const AAA_GOAL = 44;
const AA_FLOOR = 24;
// Known <=44px controls per page (icon buttons in dense tables). Cap, not ban.
const AAA_BUDGET = 60;

async function auditPage(page: Page, label: string) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow, `${label}: horizontal overflow`).toBeLessThanOrEqual(2);

  const sizes = await page
    .locator('main button, main input, main select, main textarea, main a[role="button"], main [role="tab"]')
    .evaluateAll((elements) =>
      elements
        .filter((el) => {
          const rect = el.getBoundingClientRect();
          const style = getComputedStyle(el);
          if (style.visibility === 'hidden' || style.display === 'none') return false;
          if (rect.width === 0 || rect.height === 0) return false;
          // Native checkbox/radio: the tap target is its wrapping label.
          const input = el as HTMLInputElement;
          if (input.tagName === 'INPUT' && ['checkbox', 'radio'].includes(input.type)) return false;
          return true;
        })
        .map((el) => {
          const rect = el.getBoundingClientRect();
          const text = (el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 40);
          return {
            desc: `${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''} "${text}" ${Math.round(rect.width)}x${Math.round(rect.height)}`,
            h: rect.height,
            w: rect.width,
            html: el.outerHTML.replace(/\s+/g, ' ').slice(0, 180),
          };
        }),
    );

  const belowAa = sizes.filter((s) => s.h < AA_FLOOR || s.w < AA_FLOOR);
  if (belowAa.length) {
    console.log(`[below-aa] ${label}: ` + belowAa.map((s) => s.desc).join(' | '));
    for (const s of belowAa.slice(0, 8)) console.log(`[below-aa-html] ${label}: ${(s as any).html}`);
  }
  expect(belowAa, `${label}: controls below ${AA_FLOOR}px (WCAG 2.5.8 AA)`).toEqual([]);
  const belowAaa = sizes.filter((s) => s.h < AAA_GOAL);
  expect(
    belowAaa.length,
    `${label}: ${belowAaa.length} controls below ${AAA_GOAL}px AAA goal (first: ${belowAaa.slice(0, 5).map((s) => s.desc).join(' | ')})`,
  ).toBeLessThanOrEqual(AAA_BUDGET);
}

test.describe('Phase 5 · mobile hardening', () => {
  test('public website: no overflow, controls sized', async ({ page }) => {
    for (const path of ['/', '/fleet', '/pricing', '/contact', '/blog']) {
      await page.goto(path, { waitUntil: 'domcontentloaded' });
      await expect(page.locator('main')).toBeVisible();
      await auditPage(page, `public ${path}`);
    }
  });

  test('customer portal: no overflow, controls sized', async ({ page }) => {
    await customerLogin(page);
    for (const path of [
      '/customer/dashboard',
      '/customer/book',
      '/customer/bookings',
      '/customer/invoices',
      '/customer/rewards',
      '/customer/profile',
    ]) {
      await page.goto(path, { waitUntil: 'domcontentloaded' });
      await expect(page.locator('main')).toBeVisible({ timeout: 20_000 });
      await auditPage(page, `customer ${path}`);
    }
  });

  test('admin console: no overflow, controls sized', async ({ page }) => {
    await staffLogin(page, 'tenant');
    for (const path of [
      '/admin/dashboard',
      '/admin/bookings',
      '/admin/approvals',
      '/admin/vehicles',
      '/admin/entitlements',
      '/admin/audit-logs',
      '/admin/integrations',
      '/admin/leads/pipeline',
    ]) {
      await page.goto(path, { waitUntil: 'domcontentloaded' });
      await expect(page.locator('main')).toBeVisible({ timeout: 20_000 });
      await auditPage(page, `admin ${path}`);
    }
  });

  test('driver duty console: no overflow, controls sized', async ({ page }) => {
    await staffLogin(page, 'driver');
    for (const path of ['/driver/duty', '/driver/profile', '/driver/notifications']) {
      await page.goto(path, { waitUntil: 'domcontentloaded' });
      await expect(page.locator('main')).toBeVisible({ timeout: 20_000 });
      await auditPage(page, `driver ${path}`);
    }
  });
});
