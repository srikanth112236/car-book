import { test, expect, type APIRequestContext, type Page } from '@playwright/test';
import { API_BASE, COMPANY_ID } from './helpers';

async function dismissCookies(page: Page) {
  const accept = page.getByRole('button', { name: /Accept all/i });
  await accept.waitFor({ timeout: 3500 }).catch(() => undefined);
  if (await accept.isVisible().catch(() => false)) await accept.click();
}

async function liveListings(request: APIRequestContext): Promise<any[]> {
  const res = await request.get(`${API_BASE}/public/marketplace/listings?companyId=${COMPANY_ID}&limit=50`);
  const body = await res.json().catch(() => ({}));
  return body?.rows ?? [];
}

/**
 * Phase 3: search experience — four search modes (vehicle, place, one-way trip,
 * round trip with dates + passengers), spotlight suggestions (popular cities /
 * types, recent searches and bookings), upgraded filter panel, results summary
 * and trip-mode map route with list↔map hover sync.
 */
test.describe('Marketplace search experience (Phase 3)', () => {
  test('one-way and round-trip modes filter by origin, destination and passengers', async ({ page }) => {
    await page.goto('/marketplace');
    await expect(page.getByRole('heading', { name: /rent from verified partners/i })).toBeVisible();
    await dismissCookies(page);

    const modeGroup = page.getByRole('group', { name: 'Search mode' });
    await expect(modeGroup.getByRole('button', { name: 'Find a vehicle' })).toBeVisible();
    await expect(modeGroup.getByRole('button', { name: 'Where are you going?' })).toBeVisible();
    await expect(modeGroup.getByRole('button', { name: 'One-way trip' })).toBeVisible();
    await expect(modeGroup.getByRole('button', { name: 'Round trip' })).toBeVisible();

    // Switch to One-way trip: From / To / dates / passengers controls appear.
    await modeGroup.getByRole('button', { name: 'One-way trip' }).click();
    await expect(page).toHaveURL(/mode=oneway/);
    const from = page.getByLabel('From', { exact: true });
    const to = page.getByLabel('To', { exact: true });
    await expect(from).toBeVisible();
    await expect(to).toBeVisible();
    await expect(page.locator('[role="search"]').getByRole('button', { name: /Pick dates/i })).toBeVisible();
    await expect(page.getByRole('group', { name: 'Passengers' })).toBeVisible();
    await expect(page.getByTestId('passenger-count')).toHaveText('1');

    await from.fill('Hyderabad');
    await expect(page).toHaveURL(/from=Hyderabad/);
    await to.fill('Pune');
    await expect(page).toHaveURL(/to=Pune/);
    await expect(page.locator('.mk-card').first()).toBeVisible({ timeout: 20_000 });
    // One-way supply in Hyderabad: cars and bikes (3 each).
    await expect(page.locator('.mk-card').filter({ hasText: /Demo car/ })).toHaveCount(3);
    await expect(page.locator('.mk-card').filter({ hasText: /Demo bike/ })).toHaveCount(3);

    // 5 passengers keeps 5-seat cars and excludes bikes (which have no seat count).
    const inc = page.getByRole('button', { name: 'Increase passengers' });
    for (let i = 0; i < 4; i += 1) await inc.click();
    await expect(page.getByTestId('passenger-count')).toHaveText('5');
    await expect(page).toHaveURL(/passengers=5/);
    await expect(page.locator('.mk-card').filter({ hasText: /Demo car/ })).toHaveCount(3, { timeout: 15_000 });
    await expect(page.locator('.mk-card').filter({ hasText: /Demo bike/ })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'From: Hyderabad' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'To: Pune' })).toBeVisible();
    await expect(page.getByRole('button', { name: '5 passengers' })).toBeVisible();

    // 6 passengers: no one-way vehicle has 6 seats in this slice -> empty state.
    await inc.click();
    await expect(page.getByTestId('passenger-count')).toHaveText('6');
    await expect(page.getByRole('heading', { name: 'No listings match those filters' })).toBeVisible({ timeout: 15_000 });

    // Back to 5 passengers gives results again.
    await page.getByRole('button', { name: 'Decrease passengers' }).click();
    await expect(page.locator('.mk-card').first()).toBeVisible({ timeout: 15_000 });

    // Round trip keeps From/To/dates/passengers but drops the one-way-only constraint.
    await modeGroup.getByRole('button', { name: 'Round trip' }).click();
    await expect(page).toHaveURL(/mode=roundtrip/);
    await expect(from).toHaveValue('Hyderabad');
    await expect(to).toHaveValue('Pune');
    await expect(page.getByTestId('passenger-count')).toHaveText('5');
    // Buses (40 seats) become eligible again because one-way is no longer forced.
    await expect(page.locator('.mk-card').filter({ hasText: /Demo bus/ }).first()).toBeVisible({ timeout: 20_000 });
  });

  test('spotlight shows popular cities/types, recent searches and recent bookings', async ({ page, request }) => {
    const rows = await liveListings(request);
    test.skip(rows.length === 0, 'No live marketplace listings');
    const target = rows.find((r) => /Demo car - Demo Fleet Co/.test(r.title)) ?? rows[0];

    await page.goto('/marketplace');
    await expect(page.getByRole('heading', { name: /rent from verified partners/i })).toBeVisible();
    await dismissCookies(page);
    await expect(page.locator('.mk-card').first()).toBeVisible({ timeout: 20_000 });

    const combo = page.locator('input[role="combobox"]');
    await combo.focus();
    const listbox = page.getByRole('listbox', { name: 'Search suggestions' });
    await expect(listbox).toBeVisible();
    await expect(listbox).toContainText('Popular vehicle types');
    await expect(listbox).toContainText('Popular cities');
    await expect(listbox.getByRole('option', { name: /Hyderabad/ }).first()).toBeVisible();
    await expect(listbox.getByRole('option', { name: /^Car/ }).first()).toBeVisible();

    // Choosing a popular city applies the city filter and becomes a recent search.
    await listbox.getByRole('option', { name: /Hyderabad/ }).first().click();
    await expect(page).toHaveURL(/city=Hyderabad/);
    await expect(combo).toHaveValue('Hyderabad');

    await page.getByRole('button', { name: 'Clear search' }).click();
    await combo.focus();
    await expect(listbox).toBeVisible();
    await expect(listbox).toContainText('Recent searches');
    await expect(listbox.getByRole('option', { name: /Hyderabad/ }).first()).toBeVisible();

    // Recent bookings memory (written on booking success) renders a Book-again option.
    await page.evaluate(
      ([listing]) => {
        localStorage.setItem(
          'mk-recent-bookings',
          JSON.stringify([
            {
              listingId: listing._id,
              title: listing.title,
              bookingNumber: 'BK-SPOTLIGHT-1',
              date: '2028-02-01',
            },
          ]),
        );
      },
      [target],
    );
    await page.reload();
    await expect(page.getByRole('heading', { name: /rent from verified partners/i })).toBeVisible();
    await page.locator('input[role="combobox"]').focus();
    await expect(listbox).toBeVisible({ timeout: 10_000 });
    await expect(listbox).toContainText('Recent bookings');
    const bookingOption = listbox.getByRole('option', { name: new RegExp(target.title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) });
    await expect(bookingOption).toContainText('BK-SPOTLIGHT-1');
    await bookingOption.click();
    await expect(page).toHaveURL(new RegExp(`/marketplace/${target._id}`));
    await expect(page.getByRole('heading', { level: 1, name: target.title })).toBeVisible({ timeout: 20_000 });
  });

  test('filter panel: show more types, sticky Apply/Reset footer, quick filter All reset', async ({ page }) => {
    await page.goto('/marketplace');
    await expect(page.getByRole('heading', { name: /rent from verified partners/i })).toBeVisible();
    await dismissCookies(page);

    // Quick filter narrows category counts; All resets quick filters.
    const filtersBtn = page.getByRole('button', { name: 'Filters', exact: true });
    await filtersBtn.click();
    const busPill = page.getByRole('button', { name: /^Bus \/ coach,/ });
    await expect(busPill).toBeVisible();
    await expect(busPill).toHaveAttribute('aria-label', /available/);
    const busBefore = (await busPill.getAttribute('aria-label')) || '';
    expect(busBefore).not.toMatch(/, 0 available$/);

    await page.getByRole('button', { name: 'One-way', exact: true }).click();
    await expect(page).toHaveURL(/oneWay=1/);
    await expect(busPill).toHaveAttribute('aria-label', /^Bus \/ coach, 0 available$/, { timeout: 15_000 });
    await page.getByRole('button', { name: 'All quick filters' }).click();
    await expect(page).not.toHaveURL(/oneWay=1/);
    await expect(busPill).not.toHaveAttribute('aria-label', /^Bus \/ coach, 0 available$/, { timeout: 15_000 });

    // Commercial group collapses to 3 with a Show more toggle.
    await expect(page.getByRole('button', { name: /^Crane/ })).toHaveCount(0);
    const showMore = page.getByRole('button', { name: /Show 2 more types/i });
    await expect(showMore).toBeVisible();
    await expect(showMore).toHaveAttribute('aria-expanded', 'false');
    await showMore.click();
    await expect(page.getByRole('button', { name: /^Crane/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /^Equipment/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /Show fewer types/i })).toHaveAttribute('aria-expanded', 'true');

    // Select Equipment -> active tray + panel header Reset all + footer enabled.
    await page.getByRole('button', { name: /^Equipment/ }).click();
    await expect(page).toHaveURL(/assetClass=equipment/);
    await expect(page.getByRole('button', { name: 'Reset all', exact: true })).toBeVisible();
    const apply = page.getByRole('button', { name: /Apply filters ·/ });
    await expect(apply).toBeVisible();
    await expect(apply).toContainText(/1 result/);
    await apply.click();
    await expect(page.locator('#mk-desktop-filters')).toHaveCount(0);
    await expect(filtersBtn).toHaveAttribute('aria-expanded', 'false');

    // Results header summary names the applied filter and offers Reset search.
    await expect(page.getByText(/Equipment$/).first()).toBeVisible();
    const resetSearch = page.getByRole('button', { name: 'Reset all filters' });
    await expect(resetSearch).toBeVisible();
    await resetSearch.click();
    await expect(page).not.toHaveURL(/assetClass=/);
    await expect(page.locator('.mk-card').first()).toBeVisible({ timeout: 20_000 });
  });

  test('trip-mode area map draws an approximate route and highlights city pins on list hover', async ({ page }) => {
    await page.goto('/marketplace?mode=oneway&from=Hyderabad&to=Pune');
    await expect(page.getByRole('heading', { name: /rent from verified partners/i })).toBeVisible();
    await dismissCookies(page);
    await expect(page.locator('.mk-card').first()).toBeVisible({ timeout: 20_000 });

    await page.getByRole('button', { name: /Area map/i }).click();
    const map = page.locator('[data-testid="marketplace-map"]');
    await expect(map).toBeVisible();
    await expect(page.getByTestId('map-route-label')).toBeVisible();
    await expect(page.getByTestId('map-route-label')).toHaveText('Hyderabad → Pune');
    await expect(page.locator('p.sr-only').filter({ hasText: /Route shown from Hyderabad to Pune/ })).toHaveCount(1);
    await expect(map.locator('.mk-map-route-origin')).toHaveText('From: Hyderabad');
    await expect(map.locator('.mk-map-route-destination')).toHaveText('To: Pune');

    // Hovering a listing highlights its city pin; leaving clears it.
    const firstItem = page.locator('[data-map-list-item]').first();
    await expect(firstItem).toBeVisible();
    await firstItem.hover();
    const hydPin = map.locator('.mk-map-pin[data-city="Hyderabad"]').first();
    await expect(hydPin).toHaveAttribute('data-active', 'true');
    await page.mouse.move(5, 5);
    await expect(hydPin).toHaveAttribute('data-active', 'false');
  });
});
