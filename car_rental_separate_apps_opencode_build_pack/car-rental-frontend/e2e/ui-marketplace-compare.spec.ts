import { test, expect } from '@playwright/test';
import { API_BASE, COMPANY_ID } from './helpers';

/**
 * Compare v2 E2E: URL-synced selection, grouped best-value modal, focus
 * handling and full-screen mobile layout. Skips when demo data is absent.
 */
test.describe('Marketplace Compare v2', () => {
  test('selection is URL-synced and the modal shows grouped best-value rows', async ({ page }) => {
    await page.goto('/marketplace');
    await expect(page.getByRole('heading', { name: /rent from verified partners/i })).toBeVisible();
    const acceptCookies = page.getByRole('button', { name: /Accept all/i });
    await acceptCookies.waitFor({ timeout: 4000 }).catch(() => undefined);
    if (await acceptCookies.isVisible().catch(() => false)) await acceptCookies.click();

    // Warm the compact search shell before scrolling cards so the layout is stable.
    await page.evaluate(() => window.scrollTo({ top: 350, behavior: 'instant' as ScrollBehavior }));
    await page.waitForTimeout(300);
    const clickCompare = async () => {
      const btn = page.getByRole('button', { name: 'Compare', exact: true }).first();
      await btn.waitFor({ timeout: 25_000 });
      await btn.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' as ScrollBehavior }));
      await page.waitForTimeout(150);
      await btn.click();
    };
    await clickCompare();
    await clickCompare();
    await expect(page).toHaveURL(/compare=[^,&]+,[^,&]+/);

    // Tray reflects selection and survives a refresh (shareable URL).
    await expect(page.getByText('Compare 2/3')).toBeVisible();
    const compareUrl = page.url();
    await page.reload();
    await expect(page.getByText('Compare 2/3')).toBeVisible({ timeout: 25_000 });

    await page.getByRole('button', { name: /^Compare 2$/ }).click();
    const dialog = page.getByRole('dialog', { name: 'Compare vehicles' });
    await expect(dialog).toBeVisible();
    await expect(dialog).toBeFocused();
    for (const group of ['Pricing', 'Vehicle', 'Trust & policy']) {
      await expect(dialog.locator('th, td', { hasText: new RegExp(`^${group}$`) }).first()).toBeVisible();
    }
    await expect(dialog.getByRole('button', { name: /Add another vehicle/i })).toBeVisible();
    await expect(dialog.getByText(/Lowest price|Lowest deposit|Most seats|Newest|Top rated|Shortest/).first()).toBeVisible();

    // Esc closes and restores scrolling.
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect.poll(() => page.evaluate(() => document.body.style.overflow)).not.toBe('hidden');

    // Starting from a shared URL works directly, and removing an item updates the URL.
    await page.goto(compareUrl);
    await expect(page.getByText('Compare 2/3')).toBeVisible({ timeout: 25_000 });
    await page.getByRole('button', { name: /^Remove / }).first().click();
    await expect(page.getByText('Compare 1/3')).toBeVisible();
    await expect(page).toHaveURL(/compare=[^,&]+$/);
    await expect(page.getByRole('button', { name: /^Compare 1$/ })).toBeDisabled();
    await page.getByRole('button', { name: 'Clear' }).click();
    await expect(page).not.toHaveURL(/compare=/);
  });

  test('modal is full-screen on a mobile viewport', async ({ page, request }) => {
    const res = await request.get(`${API_BASE}/public/marketplace/listings?companyId=${COMPANY_ID}&limit=24`);
    const body = await res.json().catch(() => ({}));
    const rows: any[] = body?.rows ?? [];
    test.skip(rows.length < 2, 'Need at least 2 live marketplace listings');

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/marketplace?compare=${rows[0]._id},${rows[1]._id}`);
    await expect(page.getByRole('heading', { name: /rent from verified partners/i })).toBeVisible();
    const accept = page.getByRole('button', { name: /Accept all/i });
    await accept.waitFor({ timeout: 4000 }).catch(() => undefined);
    if (await accept.isVisible().catch(() => false)) await accept.click();
    await page.getByRole('button', { name: /^Compare 2$/ }).click();
    const dialog = page.getByRole('dialog', { name: 'Compare vehicles' });
    await expect(dialog).toBeVisible({ timeout: 25_000 });
    const box = await dialog.boundingBox();
    // Full-screen on mobile (allow for fractional viewport/scrollbar rounding).
    expect(box?.width).toBeGreaterThanOrEqual(380);
    expect(box?.height).toBeGreaterThanOrEqual(830);
  });
});
