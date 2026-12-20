import { test, expect, type Page } from '@playwright/test';

async function dismissCookies(page: Page) {
  const accept = page.getByRole('button', { name: /Accept all/i });
  await accept.waitFor({ timeout: 3500 }).catch(() => undefined);
  if (await accept.isVisible().catch(() => false)) await accept.click();
}

test.describe('Marketplace P8.7: segments, OpenStreetMap map, shared transitions', () => {
  test('operator segments are interactive tabs with server counts, keyboard support and View all', async ({ page }) => {
    const segmentsResponse = page.waitForResponse((res) => res.url().includes('/public/marketplace/segments') && res.status() === 200);
    await page.goto('/marketplace');
    await expect(page.getByRole('heading', { name: /rent from verified partners/i })).toBeVisible();
    await dismissCookies(page);

    const res = await segmentsResponse;
    const segments = await res.json();
    test.skip(!Array.isArray(segments) || segments.length === 0, 'No marketplace segments seeded');

    await expect(page.getByRole('heading', { name: /browse by segment/i })).toBeVisible();
    await expect(page.getByRole('tablist', { name: 'Seller segments' })).toBeVisible();
    // One panel at a time keeps the page clean instead of stacking duplicate rails.
    await expect(page.getByRole('tabpanel')).toHaveCount(1);

    for (const seg of segments) {
      const tab = page.getByRole('tab', { name: new RegExp(seg.title) }).first();
      await expect(tab).toBeVisible({ timeout: 20_000 });
      await tab.click();
      await expect(tab).toHaveAttribute('aria-selected', 'true');
      const panel = page.getByRole('tabpanel', { name: new RegExp(seg.title) });
      await expect(panel).toBeVisible();
      await expect(panel).toContainText(`${seg.count} listing${seg.count === 1 ? '' : 's'}`);
      await expect(panel).toContainText(seg.blurb);
      await expect(panel.locator('[data-listing-card]').first()).toBeVisible();
      await expect(page.getByRole('tabpanel')).toHaveCount(1);
    }

    // Arrow keys move between tabs (roving tabindex).
    const first = segments[0];
    const last = segments[segments.length - 1];
    const firstTab = page.getByRole('tab', { name: new RegExp(first.title) }).first();
    await firstTab.click();
    await firstTab.focus();
    await page.keyboard.press('End');
    await expect(page.getByRole('tab', { name: new RegExp(last.title) }).first()).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('tab', { name: new RegExp(last.title) }).first()).toBeFocused();
    await page.keyboard.press('Home');
    await expect(firstTab).toHaveAttribute('aria-selected', 'true');

    // View all narrows to the chosen segment and hides the tab showcase.
    await page.getByRole('button', { name: `View all ${first.title}` }).click();
    await expect(page).toHaveURL(new RegExp(`sellerType=${first.type}`));
    await expect(page.getByRole('tablist', { name: 'Seller segments' })).toHaveCount(0);
    const banner = page.getByRole('region', { name: 'Active segment' });
    await expect(banner).toBeVisible();
    await expect(banner).toContainText(first.title);
    await expect(banner).toContainText(first.blurb);
    await expect(page.getByRole('button', { name: `Remove ${first.title}` })).toBeVisible();
    await expect(page.locator('.mk-card').first()).toBeVisible({ timeout: 20_000 });

    // The banner's reset returns to the segment tabs.
    await banner.getByRole('button', { name: /All sellers/i }).click();
    await expect(page).not.toHaveURL(/sellerType=/);
    await expect(page.getByRole('tablist', { name: 'Seller segments' })).toBeVisible({ timeout: 20_000 });

    // The active-filter chip's Clear all also works.
    await firstTab.click();
    await page.getByRole('button', { name: `View all ${first.title}` }).click();
    await expect(page).toHaveURL(new RegExp(`sellerType=${first.type}`));
    await page.getByRole('button', { name: /Clear all \(1\)/ }).click();
    await expect(page).not.toHaveURL(/sellerType=/);
    await expect(page.getByRole('tablist', { name: 'Seller segments' })).toBeVisible({ timeout: 20_000 });
  });

  test('area view uses real OpenStreetMap tiles with accessible city pins that filter the list', async ({ page }) => {
    const tileRequests: string[] = [];
    await page.route(/https:\/\/[a-c]\.tile\.openstreetmap\.org\/.+/, async (route) => {
      tileRequests.push(route.request().url());
      await route.fulfill({
        status: 200,
        contentType: 'image/svg+xml',
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="256" height="256" fill="#e6f2ef"/></svg>',
      });
    });

    await page.goto('/marketplace');
    await expect(page.getByRole('heading', { name: /rent from verified partners/i })).toBeVisible();
    await dismissCookies(page);
    await expect(page.locator('.mk-card').first()).toBeVisible({ timeout: 20_000 });

    await page.getByRole('button', { name: /Area map/i }).click();
    const map = page.locator('[data-testid="marketplace-map"]');
    await expect(map).toBeVisible();
    await expect(map).toHaveClass(/leaflet-container/);
    await expect(map).toHaveAttribute('aria-label', /OpenStreetMap showing marketplace listings by city/);
    await expect(page.getByRole('region', { name: /OpenStreetMap showing marketplace listings by city/ })).toBeVisible();
    await expect(page.locator('p.sr-only').filter({ hasText: /Cities on map:/ })).toContainText(/Hyderabad \(\d+ listings?\)/);
    await expect(page.getByRole('link', { name: 'OpenStreetMap' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Fit map to all cities' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Zoom in' })).toBeVisible();
    await page.getByRole('button', { name: 'Fit map to all cities' }).click();
    await expect(page.getByText(/Click a city pin to filter listings/)).toBeVisible({ timeout: 10_000 });

    await expect.poll(() => tileRequests.length, { timeout: 15_000 }).toBeGreaterThan(0);
    expect(tileRequests.some((url) => /tile\.openstreetmap\.org\/\d+\/\d+\/\d+\.png/.test(url))).toBe(true);

    const pin = page.getByRole('button', { name: /Show \d+ listings? in Hyderabad/ });
    await expect(pin).toBeVisible({ timeout: 15_000 });
    await expect(pin).toContainText('Hyderabad');
    await pin.click();

    await expect(page).toHaveURL(/city=Hyderabad/);
    await expect(page.locator('[data-testid="marketplace-map"]')).toHaveCount(0);
    // Filter state is surfaced either by the compact pill or the expanded active-chip tray.
    await expect
      .poll(async () => {
        const compactFilter = await page.getByRole('button', { name: /Show filters, 1 active/ }).isVisible().catch(() => false);
        const activeChip = await page.getByText('📍 Hyderabad').isVisible().catch(() => false);
        return compactFilter || activeChip;
      })
      .toBe(true);
    await expect(page.locator('.mk-card').first()).toBeVisible({ timeout: 20_000 });
  });

  test('card → detail navigation runs a shared-element transition and honours reduced motion', async ({ page }) => {
    await page.goto('/marketplace');
    await expect(page.getByRole('heading', { name: /rent from verified partners/i })).toBeVisible();
    await dismissCookies(page);
    await expect(page.locator('.mk-card').first()).toBeVisible({ timeout: 20_000 });

    // Replace startViewTransition with a spy that records named elements and skips the animation.
    await page.evaluate(() => {
      const doc = document as any;
      const calls: string[][] = [];
      (window as any).__vtCalls = calls;
      doc.startViewTransition = (cb: () => unknown) => {
        const names = Array.from(document.querySelectorAll<HTMLElement>('[data-hero-img], [data-hero-title]'))
          .map((el) => el.style.viewTransitionName)
          .filter(Boolean);
        calls.push(names);
        void cb();
        return { finished: Promise.resolve(), ready: Promise.resolve(), updateCallbackDone: Promise.resolve(), skipTransition() {} };
      };
    });

    const titleLink = page.locator('.mk-card a[data-hero-title]').first();
    const title = (await titleLink.innerText()).trim();
    await titleLink.click();
    await expect(page).toHaveURL(/\/marketplace\/[a-f0-9]{24}/);
    const heading = page.getByRole('heading', { level: 1, name: title });
    await expect(heading).toBeVisible({ timeout: 20_000 });

    const calls = await page.evaluate(() => (window as any).__vtCalls as string[][]);
    expect(calls.length).toBe(1);
    expect(calls[0]).toEqual(expect.arrayContaining(['mk-hero-img', 'mk-title']));

    // Destination elements carry the shared names during the transition window…
    expect(await heading.evaluate((el) => (el as HTMLElement).style.viewTransitionName)).toBe('mk-title');
    const heroImg = page.locator(`img[alt="${title.replace(/"/g, '\\"')}"]`).first();
    if ((await heroImg.count()) > 0) {
      expect(await heroImg.evaluate((el) => (el as HTMLElement).style.viewTransitionName)).toBe('mk-hero-img');
    }
    // …and release them once the transition window closes.
    await expect.poll(() => heading.evaluate((el) => (el as HTMLElement).style.viewTransitionName), { timeout: 4000 }).toBe('');

    // Similar-listing → detail transition: old h1 name is released before the
    // card title claims mk-title, so there is never a duplicate name.
    const rail = page.locator('[aria-label^="Similar vehicles"]');
    if ((await rail.count()) > 0) {
      await page.evaluate(() => {
        const doc = document as any;
        const calls: string[][] = [];
        (window as any).__vtCalls = calls;
        doc.startViewTransition = (cb: () => unknown) => {
          const names = Array.from(document.querySelectorAll<HTMLElement>('[data-hero-img], [data-hero-title]'))
            .map((el) => el.style.viewTransitionName)
            .filter(Boolean);
          calls.push(names);
          void cb();
          return { finished: Promise.resolve(), ready: Promise.resolve(), updateCallbackDone: Promise.resolve(), skipTransition() {} };
        };
      });
      const similarLink = rail.locator('a.mk-card').first();
      const nextHref = await similarLink.getAttribute('href');
      await similarLink.locator('[data-hero-title]').click();
      await expect(page).toHaveURL(new RegExp(`${nextHref}$`));
      await expect(page.locator('h1')).toBeVisible({ timeout: 20_000 });
      const similarCalls = await page.evaluate(() => (window as any).__vtCalls as string[][]);
      expect(similarCalls.length).toBe(1);
      expect(similarCalls[0]).toEqual(expect.arrayContaining(['mk-title']));
      await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
    }

    // Back link runs a root crossfade transition (no named elements needed).
    await page.evaluate(() => {
      const doc = document as any;
      const calls: string[][] = [];
      (window as any).__vtCalls = calls;
      doc.startViewTransition = (cb: () => unknown) => {
        calls.push([]);
        void cb();
        return { finished: Promise.resolve(), ready: Promise.resolve(), updateCallbackDone: Promise.resolve(), skipTransition() {} };
      };
    });
    await page.getByRole('link', { name: /← Marketplace/ }).click();
    await expect(page).toHaveURL(/\/marketplace$/);
    expect(await page.evaluate(() => ((window as any).__vtCalls as string[][]).length)).toBe(1);

    // Reduced motion: plain navigation, no view-transition call.
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/marketplace');
    await expect(page.locator('.mk-card').first()).toBeVisible({ timeout: 20_000 });
    await page.evaluate(() => {
      const doc = document as any;
      const calls: string[][] = [];
      (window as any).__vtCalls = calls;
      doc.startViewTransition = (cb: () => unknown) => {
        calls.push(['called']);
        void cb();
        return { finished: Promise.resolve(), ready: Promise.resolve(), updateCallbackDone: Promise.resolve(), skipTransition() {} };
      };
    });
    await page.locator('.mk-card a[data-hero-title]').first().click();
    await expect(page).toHaveURL(/\/marketplace\/[a-f0-9]{24}/);
    await expect(page.locator('h1')).toBeVisible({ timeout: 20_000 });
    expect(await page.evaluate(() => ((window as any).__vtCalls as string[][]).length)).toBe(0);
  });
});
