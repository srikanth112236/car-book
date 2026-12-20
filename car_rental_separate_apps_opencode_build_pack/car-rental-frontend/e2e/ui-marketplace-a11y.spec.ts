import { test, expect, type Page } from '@playwright/test';
import { API_BASE, COMPANY_ID } from './helpers';
import { expectNoHorizontalOverflow } from './helpers/ui';

/** Dismiss the global cookie banner so it never covers bottom bars/sheets. */
async function dismissCookies(page: Page) {
  const accept = page.getByRole('button', { name: /Accept all/i });
  await accept.waitFor({ timeout: 3500 }).catch(() => undefined);
  if (await accept.isVisible().catch(() => false)) await accept.click();
}

async function liveListingIds(request: any): Promise<any[]> {
  const res = await request.get(`${API_BASE}/public/marketplace/listings?companyId=${COMPANY_ID}&limit=24`);
  const body = await res.json().catch(() => ({}));
  return body?.rows ?? [];
}

test.describe('Marketplace responsive & accessibility (P8.5)', () => {
  test('semantic landmarks, keyboard combobox, named controls and reduced motion', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/marketplace');
    await expect(page.getByRole('heading', { name: /rent from verified partners/i })).toBeVisible();
    await dismissCookies(page);

    // One H1 and a skip link to the main landmark.
    await expect(page.locator('h1')).toHaveCount(1);
    await expect(page.getByRole('link', { name: /skip to content/i }).first()).toBeAttached();
    await expect(page.locator('main')).toBeVisible();

    // Reduced motion disables entrance animations.
    await expect(page.locator('.mk-root .mk-enter').first()).toBeVisible({ timeout: 20_000 });
    const animationName = await page.locator('.mk-root .mk-enter').first().evaluate((el) => getComputedStyle(el).animationName);
    expect(animationName).toBe('none');

    // Every button has an accessible name and every image has alt text.
    const unnamedButtons = await page.evaluate(
      () =>
        [...document.querySelectorAll('button')].filter((b) => {
          const label = b.getAttribute('aria-label') || (b as HTMLElement).innerText?.trim() || b.getAttribute('title');
          return !label;
        }).length,
    );
    expect(unnamedButtons).toBe(0);
    await expect(page.locator('img:not([alt])')).toHaveCount(0);

    // Custom combobox exposes ARIA state and works fully from the keyboard.
    const combo = page.locator('input[role="combobox"]');
    await expect(combo).toHaveAttribute('aria-expanded', 'false');
    await combo.focus();
    await combo.fill('Hyd');
    await expect(combo).toHaveAttribute('aria-expanded', 'true');
    await expect(combo).toHaveAttribute('aria-controls', /.+/);
    await page.getByRole('option', { name: 'Hyderabad', exact: true }).waitFor({ timeout: 20_000 });
    await combo.press('ArrowDown');
    const activeId = await combo.getAttribute('aria-activedescendant');
    expect(activeId).toBeTruthy();
    await expect(page.locator(`#${await page.evaluate((id) => CSS.escape(id as string), activeId)}`)).toHaveAttribute('aria-selected', 'true');
    await combo.press('Enter');
    await expect(page).toHaveURL(/city=Hyderabad/);

    // Results count is a polite live region.
    const countStatus = page.locator('div[role="status"][aria-live="polite"]').filter({ hasText: /listing/i }).first();
    await expect(countStatus).toBeVisible();

    // Compare toggle is a pressed button whose description points at the card title.
    const compareButton = page.getByRole('button', { name: 'Compare', exact: true }).first();
    await expect(compareButton).toHaveAttribute('aria-pressed', 'false');
    const describedBy = await compareButton.getAttribute('aria-describedby');
    expect(describedBy).toBeTruthy();
    expect((await page.locator(`#${await page.evaluate((id) => CSS.escape(id as string), describedBy)}`).innerText()).trim().length).toBeGreaterThan(0);

    // Quick filter toggle exposes pressed state and syncs to the URL.
    await page.evaluate(() => window.scrollTo({ top: 0 }));
    const oneWay = page.getByRole('button', { name: 'One-way', exact: true }).first();
    await oneWay.click();
    await expect(oneWay).toHaveAttribute('aria-pressed', 'true');
    await expect(page).toHaveURL(/oneWay=1/);
  });

  test('mobile marketplace: no overflow, bottom-sheet filters with focus trap and Esc', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/marketplace');
    await expect(page.getByRole('heading', { name: /rent from verified partners/i })).toBeVisible();
    await dismissCookies(page);
    await expectNoHorizontalOverflow(page, 'marketplace mobile');

    const fab = page.locator('#mk-open-filters');
    await expect(fab).toBeVisible();
    await expect(fab).toHaveAttribute('aria-haspopup', 'dialog');
    if (await page.evaluate(() => matchMedia('(pointer: coarse)').matches)) {
      const box = await fab.boundingBox();
      expect(box?.height).toBeGreaterThanOrEqual(44);
    }
    await fab.click();

    const dialog = page.getByRole('dialog', { name: 'Filters' });
    await expect(dialog).toBeVisible();
    await expect(dialog).toBeFocused();
    await expect.poll(() => page.evaluate(() => document.body.style.overflow)).toBe('hidden');

    // Focus stays trapped inside the sheet while tabbing.
    for (let i = 0; i < 10; i += 1) {
      await page.keyboard.press('Tab');
      const inside = await page.evaluate(() => Boolean(document.activeElement?.closest('[role="dialog"]')));
      expect(inside).toBe(true);
    }

    // Pick a category inside the sheet, then close with Esc.
    await dialog.getByRole('button', { name: /^Car\b/ }).click();
    await expect(page).toHaveURL(/assetClass=car/);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(fab).toBeFocused();
    await expect.poll(() => page.evaluate(() => document.body.style.overflow)).not.toBe('hidden');

    // The mobile filter FAB reflects active filters.
    await expect(fab).toHaveText(/Filters \(1\)/);
    await expectNoHorizontalOverflow(page, 'marketplace mobile filtered');
  });

  test('mobile detail: sticky book bar opens a bottom-sheet booking flow', async ({ page, request }) => {
    const rows = await liveListingIds(request);
    test.skip(rows.length === 0, 'No live marketplace listings');
    const listing = rows[0];

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/marketplace/${listing._id}`);
    await expect(page.getByRole('heading', { level: 1, name: listing.title })).toBeVisible({ timeout: 25_000 });
    await dismissCookies(page);
    await expectNoHorizontalOverflow(page, 'listing mobile');

    // Inline desktop panel is not rendered on mobile; the sticky bar opens a sheet.
    await expect(page.locator('#booking-panel')).toHaveCount(0);
    const bookNow = page.locator('.fixed.inset-x-0.bottom-0').getByRole('button', { name: 'Book now' });
    await expect(bookNow).toBeVisible();
    await expect(bookNow).toHaveAttribute('aria-haspopup', 'dialog');
    await bookNow.click();

    const sheet = page.getByRole('dialog', { name: new RegExp(`Book ${listing.title.slice(0, 20)}`, 'i') });
    await expect(sheet).toBeVisible();
    await expect(sheet).toBeFocused();
    await expect(sheet.getByRole('heading', { name: /check price & book/i })).toBeVisible();
    await expect(sheet.getByRole('button', { name: /pick dates/i })).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.body.style.overflow)).toBe('hidden');

    // Esc layered behaviour: first closes the inner calendar, then the sheet.
    await sheet.getByRole('button', { name: /pick dates/i }).click();
    const calendar = page.getByRole('dialog', { name: 'Choose rental dates' });
    await expect(calendar).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(calendar).toBeHidden();
    await expect(sheet).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(sheet).toBeHidden();
    await expect(bookNow).toBeFocused();
    await expect.poll(() => page.evaluate(() => document.body.style.overflow)).not.toBe('hidden');

    // Keyboard users can open the sheet too, and close it with the visible close button.
    await bookNow.focus();
    await page.keyboard.press('Enter');
    await expect(sheet).toBeVisible();
    await sheet.getByRole('button', { name: 'Close booking' }).click();
    await expect(sheet).toBeHidden();
  });

  test('desktop detail and dialogs: seller drawer, lightbox and focus restore', async ({ page, request }) => {
    const rows = await liveListingIds(request);
    test.skip(rows.length === 0, 'No live marketplace listings');
    const listing = rows.find((r: any) => r.mainImage || (r.images ?? []).length > 0) ?? rows[0];

    await page.goto(`/marketplace/${listing._id}`);
    await expect(page.getByRole('heading', { level: 1, name: listing.title })).toBeVisible({ timeout: 25_000 });
    await dismissCookies(page);
    await expectNoHorizontalOverflow(page, 'listing desktop');
    await expect(page.locator('#booking-panel')).toBeVisible();

    // Seller profile is a named, focus-trapped dialog that restores focus.
    const profileTrigger = page.getByRole('button', { name: /View profile/i });
    await profileTrigger.click();
    const profile = page.getByRole('dialog', { name: 'Seller profile' });
    await expect(profile).toBeVisible();
    await expect(profile).toBeFocused();
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => Boolean(document.activeElement?.closest('[role="dialog"]')))).toBe(true);
    await page.keyboard.press('Escape');
    await expect(profile).toBeHidden();
    await expect(profileTrigger).toBeFocused();

    // Hero image opens the lightbox (named dialog, close button, Esc restore).
    if (listing.mainImage || (listing.images ?? []).length > 0) {
      const enlarge = page.getByRole('button', { name: /Open photo 1 of \d+ in full screen/i });
      await enlarge.click();
      const lightbox = page.getByRole('dialog', { name: 'Image preview' });
      await expect(lightbox).toBeVisible();
      await expect(lightbox).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(lightbox).toBeHidden();
      await expect(enlarge).toBeFocused();
    }

    // Availability heat-map exposes text status for screen readers.
    await expect(page.getByText(/available/i).first()).toBeVisible();
    await expect(page.locator('[title$="available"]').first()).toBeVisible();
  });
});
