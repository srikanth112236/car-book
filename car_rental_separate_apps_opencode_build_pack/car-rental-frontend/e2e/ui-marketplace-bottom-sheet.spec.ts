import { test, expect, type Page } from '@playwright/test';
import { API_BASE, COMPANY_ID } from './helpers';

async function dismissCookies(page: Page) {
  const accept = page.getByRole('button', { name: /Accept all/i });
  await accept.waitFor({ timeout: 3500 }).catch(() => undefined);
  if (await accept.isVisible().catch(() => false)) await accept.click();
}

async function dragHeaderDown(page: Page, header: ReturnType<Page['getByTestId']>, distance: number) {
  const box = await header.boundingBox();
  expect(box).toBeTruthy();
  const x = box!.x + 70;
  const y = box!.y + 8;
  await page.mouse.move(x, y);
  await page.waitForTimeout(40);
  await page.mouse.down();
  await page.waitForTimeout(40);
  await page.mouse.move(x, y + distance, { steps: 12 });
  await page.waitForTimeout(40);
  await page.mouse.up();
}

test.describe('P7.5 Mobile bottom sheets', () => {
  test('filters sheet: handle, swipe-down dismiss, small-drag snap back and backdrop close', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/marketplace');
    await expect(page.getByRole('heading', { name: /rent from verified partners/i })).toBeVisible();
    await dismissCookies(page);

    const fab = page.locator('#mk-open-filters');
    await fab.click();
    const sheet = page.getByRole('dialog', { name: 'Filters' });
    await expect(sheet).toBeVisible();
    await expect(sheet).toBeFocused();
    await expect(sheet.getByTestId('bottom-sheet-header')).toBeVisible();
    // Let the sheet's entrance animation settle before dragging the header.
    await page.waitForTimeout(600);

    // A short drag snaps back and keeps the sheet open.
    await dragHeaderDown(page, sheet.getByTestId('bottom-sheet-header'), 30);
    await expect(sheet).toBeVisible();
    await expect.poll(() => sheet.evaluate((el) => (el as HTMLElement).style.transform || '')).toBe('');
    await page.waitForTimeout(250);

    // A long swipe down closes the sheet and returns focus to the FAB.
    await dragHeaderDown(page, sheet.getByTestId('bottom-sheet-header'), 180);
    await expect(sheet).toBeHidden();
    await expect(fab).toBeFocused();

    // Backdrop tap closes too.
    await fab.click();
    await expect(sheet).toBeVisible();
    await page.mouse.click(6, 6);
    await expect(sheet).toBeHidden();
    await expect(fab).toBeFocused();
  });

  test('booking sheet on mobile detail supports swipe-down dismiss with focus restore', async ({ page, request }) => {
    const res = await request.get(`${API_BASE}/public/marketplace/listings?companyId=${COMPANY_ID}&limit=50`);
    const rows = (await res.json().catch(() => ({})))?.rows ?? [];
    test.skip(rows.length === 0, 'No live marketplace listings');
    const listing = rows[0];

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/marketplace/${listing._id}`);
    await expect(page.getByRole('heading', { level: 1, name: listing.title })).toBeVisible({ timeout: 25_000 });
    await dismissCookies(page);

    const bookNow = page.locator('.fixed.inset-x-0.bottom-0').getByRole('button', { name: 'Book now' });
    await bookNow.click();
    const sheet = page.getByTestId('bottom-sheet');
    await expect(sheet).toBeVisible();
    await expect(sheet).toBeFocused();

    await dragHeaderDown(page, sheet.getByTestId('bottom-sheet-header'), 150);
    await expect(sheet).toBeHidden();
    await expect(bookNow).toBeFocused();
    await expect.poll(() => page.evaluate(() => document.body.style.overflow)).not.toBe('hidden');

    // Reopen and close via the sheet's close button (keyboard accessible).
    await bookNow.focus();
    await page.keyboard.press('Enter');
    await expect(sheet).toBeVisible();
    await sheet.getByRole('button', { name: 'Close booking' }).click();
    await expect(sheet).toBeHidden();
  });
});
