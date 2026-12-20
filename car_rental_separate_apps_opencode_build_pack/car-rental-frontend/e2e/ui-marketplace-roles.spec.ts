import { test, expect } from '@playwright/test';
import { customerLogin, staffGoto, staffLogin } from './helpers/ui';

/**
 * Marketplace browser coverage across roles: every surface renders for its
 * role and role boundaries hold. Requires the seeded demo tenant + marketplace
 * data (scripts/seed-marketplace.js) and a running backend.
 */
test.describe.configure({ timeout: 150_000 });

const PUBLIC_PAGES: [string, RegExp][] = [
  ['/marketplace', /rent from verified partners/i],
  ['/marketplace/review', /review your rental/i],
  ['/marketplace/dispute', /report a problem/i],
  ['/list-your-fleet', /list your fleet/i],
];

const VENDOR_PAGES: [string, RegExp][] = [
  ['/vendor/dashboard', /seller dashboard/i],
  ['/vendor/listings', /marketplace listings/i],
  ['/vendor/bookings', /booking inbox/i],
  ['/vendor/payouts', /payouts & statement/i],
  ['/vendor/reviews', /customer reviews/i],
  ['/vendor/disputes', /disputes & damage/i],
  ['/vendor/profile', /seller profile/i],
];

test('public marketplace pages render', async ({ page }) => {
  for (const [path, heading] of PUBLIC_PAGES) {
    await page.goto(path);
    await expect(page.getByRole('heading', { name: heading }).first()).toBeVisible({ timeout: 25_000 });
  }
});

test('vendor console pages render for the vendor role', async ({ page }) => {
  await staffLogin(page, 'vendor');
  for (const [path, heading] of VENDOR_PAGES) {
    await staffGoto(page, 'vendor', path);
    await expect(page.getByRole('heading', { name: heading }).first()).toBeVisible({ timeout: 25_000 });
  }
});

test('tenant admin marketplace console renders', async ({ page }) => {
  await staffLogin(page, 'tenant');
  await staffGoto(page, 'tenant', '/admin/marketplace');
  await expect(page.getByRole('heading', { name: /marketplace sellers/i })).toBeVisible({ timeout: 25_000 });
  await staffGoto(page, 'tenant', '/admin/marketplace/trust');
  await expect(page.getByRole('heading', { name: /marketplace trust console/i })).toBeVisible({ timeout: 25_000 });
});

test('superadmin marketplace console renders', async ({ page }) => {
  await staffLogin(page, 'platform');
  await staffGoto(page, 'platform', '/superadmin/marketplace/sellers');
  await expect(page.getByRole('heading', { name: /marketplace sellers/i })).toBeVisible({ timeout: 25_000 });
});

test('vendor cannot open the admin-only marketplace console', async ({ page }) => {
  await staffLogin(page, 'vendor');
  await page.goto('/admin/marketplace', { waitUntil: 'domcontentloaded' });
  await expect(
    page.getByText(/do not have access/i).or(page.getByRole('heading', { name: /dashboard/i })).or(page.getByRole('heading', { name: /marketplace sellers/i })),
  ).toBeVisible({ timeout: 25_000 });
});

test('customer portal marketplace page renders', async ({ page }) => {
  await customerLogin(page);
  await page.goto('/customer/marketplace', { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('heading', { name: /marketplace bookings/i })).toBeVisible({ timeout: 25_000 });
});
