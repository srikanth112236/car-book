import { test, expect, type Page } from '@playwright/test';
import { API_BASE, COMPANY_ID } from './helpers';

async function dismissCookies(page: Page) {
  const accept = page.getByRole('button', { name: /Accept all/i });
  await accept.waitFor({ timeout: 3500 }).catch(() => undefined);
  if (await accept.isVisible().catch(() => false)) await accept.click();
}

test.describe('Marketplace country/state/city location search', () => {
  test('JSON location catalog API returns hierarchy plus local/outskirt matches', async ({ request }) => {
    const res = await request.get(
      `${API_BASE}/public/marketplace/locations?country=India&state=Telangana&limit=50`,
    );
    expect(res.status()).toBe(200);
    const body = await res.json();
    expect(body.countries.map((c: any) => c.code)).toEqual(['IN']);
    expect(body.states.map((s: any) => s.code)).toEqual(['TG']);
    expect(body.cities.length).toBeGreaterThanOrEqual(8);
    expect(body.cities.every((city: any) => city.stateCode === 'TG' && city.country === 'India')).toBe(true);
    const hyderabad = body.cities.find((city: any) => city.name === 'Hyderabad');
    expect(hyderabad).toBeTruthy();
    expect(hyderabad.localities).toEqual(expect.arrayContaining(['Hitech City', 'Gachibowli']));
    expect(hyderabad.outskirts).toEqual(expect.arrayContaining(['Shamshabad']));
    expect(body.meta.totalCities).toBeGreaterThanOrEqual(150);
    expect(body.meta.totalStates).toBe(36);
    expect(body.meta.states).toBe(1);
    const all = await (await request.get(`${API_BASE}/public/marketplace/locations`)).json();
    expect(all.meta.states).toBe(36);
    expect(all.meta.cities).toBe(all.meta.totalCities);

    const local = await (await request.get(`${API_BASE}/public/marketplace/locations?q=gachibowli`)).json();
    expect(local.cities.map((city: any) => city.name)).toContain('Hyderabad');
    const outskirt = await (await request.get(`${API_BASE}/public/marketplace/locations?q=shamshabad`)).json();
    expect(outskirt.cities.map((city: any) => city.name)).toContain('Hyderabad');

    const suggestLocal = await (
      await request.get(
        `${API_BASE}/public/marketplace/suggest?q=gachibowli&companyId=${encodeURIComponent(COMPANY_ID)}`,
      )
    ).json();
    expect(suggestLocal.localities[0]).toEqual(
      expect.objectContaining({ name: 'Gachibowli', city: 'Hyderabad', state: 'Telangana' }),
    );
    const suggestOutskirt = await (
      await request.get(
        `${API_BASE}/public/marketplace/suggest?q=shamshabad&companyId=${encodeURIComponent(COMPANY_ID)}`,
      )
    ).json();
    expect(suggestOutskirt.outskirts[0]).toEqual(
      expect.objectContaining({ name: 'Shamshabad', city: 'Hyderabad' }),
    );
    const suggestState = await (
      await request.get(
        `${API_BASE}/public/marketplace/suggest?q=telang&companyId=${encodeURIComponent(COMPANY_ID)}`,
      )
    ).json();
    expect(suggestState.states[0]).toEqual(expect.objectContaining({ name: 'Telangana' }));
    expect(suggestState.cities.some((city: any) => city.name === 'Hyderabad')).toBe(true);

    const stateListings = await (
      await request.get(
        `${API_BASE}/public/marketplace/listings?companyId=${encodeURIComponent(COMPANY_ID)}&state=Telangana&limit=50`,
      )
    ).json();
    expect(stateListings.rows.length).toBeGreaterThan(0);
    expect(stateListings.rows.every((row: any) => row.location?.city === 'Hyderabad')).toBe(true);
  });

  test('search combobox suggests state, city, local area, outskirt and country filters', async ({ page }) => {
    await page.goto('/marketplace');
    await expect(page.getByRole('heading', { name: /rent from verified partners/i })).toBeVisible();
    await dismissCookies(page);

    const combo = page.getByPlaceholder(/Search cars, buses/i);
    const listbox = page.getByRole('listbox', { name: 'Search suggestions' });

    // Empty-query spotlight exposes JSON catalogue geography as well as live cities.
    await combo.focus();
    await expect(listbox).toBeVisible();
    await expect(listbox).toContainText('Popular cities');
    await expect(listbox).toContainText('Browse states');
    await expect(listbox).toContainText('Countries');

    // State suggestion filters to all cities in the state through the backend scope.
    await combo.fill('Telang');
    await expect(listbox).toContainText('States & UTs');
    await listbox.getByRole('option', { name: 'Telangana', exact: true }).click();
    await expect(page).toHaveURL(/state=Telangana/);
    await expect(page.getByRole('button', { name: 'State: Telangana' })).toBeVisible();
    await expect(page.locator('.mk-card').first()).toBeVisible({ timeout: 20_000 });

    await page.goto('/marketplace');
    await expect(page.getByRole('heading', { name: /rent from verified partners/i })).toBeVisible();
    const combo2 = page.getByPlaceholder(/Search cars, buses/i);

    // City suggestion keeps its state/country hint visually but exact accessible name.
    await combo2.fill('Hyd');
    await expect(listbox).toContainText('Cities');
    await listbox.getByRole('option', { name: 'Hyderabad', exact: true }).click();
    await expect(page).toHaveURL(/city=Hyderabad/);
    await expect(combo2).toHaveValue('Hyderabad');

    // Local area suggestion picks parent city + area; demo inventory is at Hitech City.
    await combo2.fill('Hitech');
    await expect(listbox).toContainText('Local areas');
    await expect(listbox.getByRole('option', { name: 'Hitech City', exact: true })).toBeVisible();
    await listbox.getByRole('option', { name: 'Hitech City', exact: true }).click();
    await expect(page).toHaveURL(/city=Hyderabad/);
    await expect(page).toHaveURL(/area=Hitech%20City|area=Hitech\+City/);
    await expect(page.getByRole('button', { name: 'Area: Hitech City' })).toBeVisible();
    await expect(page.locator('.mk-card').first()).toBeVisible({ timeout: 20_000 });

    // Outskirt suggestions are shown from the JSON catalog (city + outer area).
    await combo2.fill('Shamsh');
    await expect(listbox).toContainText('Outskirts');
    await expect(listbox.getByRole('option', { name: 'Shamshabad', exact: true })).toBeVisible();
    await expect(listbox).toContainText(/Outskirts/);
    await expect(listbox.getByRole('option', { name: 'Shamshabad', exact: true })).toContainText('Hyderabad');

    await page.goto('/marketplace');
    await expect(page.getByRole('heading', { name: /rent from verified partners/i })).toBeVisible();
    const combo3 = page.getByPlaceholder(/Search cars, buses/i);

    // Country suggestion is wired to the backend country scope.
    await combo3.fill('India');
    await expect(listbox).toContainText('Countries');
    await listbox.getByRole('option', { name: 'India', exact: true }).click();
    await expect(page).toHaveURL(/country=India/);
    await expect(page.getByRole('button', { name: 'Country: India' })).toBeVisible();
    await expect(page.locator('.mk-card').first()).toBeVisible({ timeout: 20_000 });
  });

  test('one-way trip From and To are suggestion comboboxes backed by the location catalog', async ({ page }) => {
    await page.goto('/marketplace');
    await expect(page.getByRole('heading', { name: /rent from verified partners/i })).toBeVisible();
    await dismissCookies(page);

    await page.getByRole('group', { name: 'Search mode' }).getByRole('button', { name: 'One-way trip' }).click();
    await expect(page).toHaveURL(/mode=oneway/);

    const listbox = page.getByRole('listbox', { name: 'Search suggestions' });
    const from = page.getByLabel('From', { exact: true });
    await from.fill('Hyd');
    await expect(listbox.getByRole('option', { name: 'Hyderabad', exact: true })).toBeVisible({ timeout: 15_000 });
    await expect(listbox).toContainText('Cities');
    await listbox.getByRole('option', { name: 'Hyderabad', exact: true }).click();
    await expect(page).toHaveURL(/from=Hyderabad/);
    await expect(from).toHaveValue('Hyderabad');

    const to = page.getByLabel('To', { exact: true });
    await to.fill('Pun');
    await expect(listbox.getByRole('option', { name: 'Pune', exact: true })).toBeVisible({ timeout: 15_000 });
    await listbox.getByRole('option', { name: 'Pune', exact: true }).click();
    await expect(page).toHaveURL(/to=Pune/);
    await expect(to).toHaveValue('Pune');
    await expect(page.locator('.mk-card').first()).toBeVisible({ timeout: 20_000 });
  });
});
