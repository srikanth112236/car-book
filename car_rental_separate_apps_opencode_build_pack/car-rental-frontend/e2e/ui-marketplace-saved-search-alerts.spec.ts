import { test, expect, type APIRequestContext, type Page } from '@playwright/test';
import { API_BASE, apiGet, apiPost, loginAs } from './helpers';
import { customerLogin } from './helpers/ui';

async function dismissCookies(page: Page) {
  const accept = page.getByRole('button', { name: /Accept all/i });
  await accept.waitFor({ timeout: 3500 }).catch(() => undefined);
  if (await accept.isVisible().catch(() => false)) await accept.click();
}

async function resetSession(page: Page) {
  await page.context().clearCookies();
  await page
    .evaluate(() => {
      try {
        localStorage.clear();
        sessionStorage.clear();
      } catch {
        /* ignore */
      }
    })
    .catch(() => undefined);
}

async function createLiveListing(request: APIRequestContext, token: string): Promise<{ id: string; title: string }> {
  const vendor = await loginAs(request, 'vendor');
  const platform = await loginAs(request, 'platform');
  const title = `Alert E2E Bike ${token}`;
  const payload = {
    title,
    description: 'Saved-search alert E2E listing',
    assetClass: 'bike',
    location: { city: 'Hyderabad', area: 'Hitech City' },
    vehicleSnapshot: {
      make: 'Alert',
      model: token,
      year: 2024,
      registrationNumber: `TS09AL${Math.floor(1000 + Math.random() * 8999)}`,
      seats: 2,
      fuelType: 'Petrol',
      transmission: 'Manual',
    },
    specs: { engineCc: 150, fuelType: 'Petrol', transmission: 'Manual', helmetIncluded: true },
    ratePlan: { dailyRate: 1200, selfDrive: true },
    documents: [{ type: 'rc', number: 'RC-ALERT' }, { type: 'insurance', number: 'INS-ALERT' }],
    instantBook: false,
    minDuration: 1,
  };
  const created = await apiPost(request, vendor.token, '/marketplace/listings', payload);
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  const id = String(created.body._id);
  const submitted = await apiPost(request, vendor.token, `/marketplace/listings/${id}/submit`, {});
  expect(submitted.status, JSON.stringify(submitted.body)).toBe(201);
  const approved = await apiPost(request, platform.token, `/marketplace/listings/${id}/moderate`, {
    decision: 'approve',
  });
  expect(approved.status, JSON.stringify(approved.body)).toBe(201);
  expect(approved.body?.status).toBe('live');
  return { id, title };
}

test.describe.configure({ timeout: 240_000 });

test.describe('Phase 7 saved searches & new-listing alerts', () => {
  test('save a search, manage alerts, alert once on a new matching live listing, open the deep link and results', async ({
    page,
    request,
  }) => {
    const token = `alert${Date.now().toString(36)}`;
    const searchUrl = `/marketplace?mode=vehicle&assetClass=bike&city=Hyderabad&q=${token}`;
    const searchName = 'E2E Alert Bikes';
    const renamed = 'E2E Alert Bikes Renamed';

    // 1) Signed-out visitor is asked to sign in from the Save search dialog.
    await resetSession(page);
    await page.goto(searchUrl);
    await dismissCookies(page);
    await expect(page.getByRole('heading', { name: /rent from verified partners/i })).toBeVisible({ timeout: 25_000 });
    await page.getByRole('button', { name: 'Save search', exact: true }).click();
    const signInDialog = page.getByRole('dialog', { name: 'Save this search' });
    await expect(signInDialog).toBeVisible();
    await expect(signInDialog.getByRole('link', { name: 'Sign in to save' })).toBeVisible();
    await signInDialog.getByRole('button', { name: 'Close save search' }).click();
    await expect(signInDialog).toHaveCount(0);

    // 2) Signed-in customer saves the current search from marketplace results.
    await resetSession(page);
    await customerLogin(page);
    await page.goto(searchUrl, { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: /rent from verified partners/i })).toBeVisible({ timeout: 25_000 });
    await page.getByRole('button', { name: 'Save search', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Save this search' });
    await expect(dialog).toBeVisible();
    const nameInput = dialog.getByLabel('Search name');
    await expect(nameInput).toBeVisible();
    await nameInput.fill(searchName);
    await dialog.getByRole('button', { name: 'Save search', exact: true }).click();
    await expect(page.getByText(/Search saved/i).first()).toBeVisible({ timeout: 20_000 });
    await expect(dialog).toHaveCount(0);

    const customer = await loginAs(request, 'customer');
    const savedRes = await apiGet(request, customer.token, '/portal/marketplace/saved-searches');
    expect(savedRes.status).toBe(200);
    const saved = (savedRes.body ?? []).find((s: any) => s.name === searchName);
    expect(saved, 'saved search persisted for the customer').toBeTruthy();
    expect(saved.filters).toEqual(expect.objectContaining({ assetClass: 'bike', city: 'Hyderabad', q: token }));
    expect(saved.query).toContain(`q=${token}`);
    expect(saved.alertsEnabled).toBe(true);
    const searchId = String(saved._id);

    // 3) Saved Searches portal page: live match count, toggle alerts, rename.
    await page.goto('/customer/marketplace/saved-searches', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: 'Saved searches' })).toBeVisible({ timeout: 25_000 });
    const card = page.locator(`[data-testid="saved-search-card"][data-search-id="${searchId}"]`);
    await expect(card).toBeVisible({ timeout: 20_000 });
    await expect(card).toContainText(searchName);
    await expect(card).toContainText('Bike / scooter');
    await expect(card).toContainText('Hyderabad');
    await expect(card.getByTestId('saved-search-match-count')).toContainText('0 live matches now');
    const alertSwitch = card.getByRole('switch', { name: `Alerts for ${searchName}` });
    await expect(alertSwitch).toHaveAttribute('aria-checked', 'true');
    await alertSwitch.click();
    await expect(card.getByRole('switch', { name: `Alerts for ${searchName}` })).toHaveAttribute('aria-checked', 'false');
    await expect(page.getByText(/Alerts turned off/i)).toBeVisible();
    await card.getByRole('switch', { name: `Alerts for ${searchName}` }).click();
    await expect(card.getByRole('switch', { name: `Alerts for ${searchName}` })).toHaveAttribute('aria-checked', 'true');
    await expect(card).toHaveAttribute('data-alerts', 'on');

    await card.getByRole('button', { name: 'Rename' }).click();
    await card.getByLabel('Search name').fill(renamed);
    await card.getByRole('button', { name: 'Save name' }).click();
    await expect(card.getByRole('heading', { name: renamed })).toBeVisible({ timeout: 15_000 });
    const toggledCard = page.locator(`[data-testid="saved-search-card"][data-search-id="${searchId}"]`);
    await expect(toggledCard.getByRole('switch', { name: `Alerts for ${renamed}` })).toHaveAttribute(
      'aria-checked',
      'true',
    );

    // 4) A new matching listing goes live (vendor creates, moderator approves).
    const listing = await createLiveListing(request, token);

    const notifs = await apiGet(request, customer.token, '/portal/notifications?limit=50');
    const items: any[] = Array.isArray(notifs.body) ? notifs.body : notifs.body?.data ?? [];
    const matchNotifs = items.filter(
      (n: any) => n.event === 'marketplace.search.matched' && String(n.message || '').includes(listing.title),
    );
    expect(matchNotifs).toHaveLength(1);
    expect(matchNotifs[0].title).toBe('New listing matches your saved search');
    expect(matchNotifs[0].message).toContain(`New match for "${renamed}"`);
    expect(matchNotifs[0].message).toContain('Hyderabad');
    expect(matchNotifs[0].link).toBe('/customer/marketplace/saved-searches');

    // 5) Bell shows the alert; its deep link opens the Saved Searches page.
    await page.goto('/customer/marketplace', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: /marketplace bookings/i })).toBeVisible({ timeout: 25_000 });
    await page.getByRole('button', { name: 'Open notifications' }).click();
    await expect(page.getByText(new RegExp(`New match for "${renamed}"`)).first()).toBeVisible({ timeout: 15_000 });
    await page.getByRole('link', { name: /View Details/i }).first().click();
    await page.waitForURL(/\/customer\/marketplace\/saved-searches/);
    await expect(page.getByRole('heading', { name: 'Saved searches' })).toBeVisible({ timeout: 20_000 });
    const alertCard = page.locator(`[data-testid="saved-search-card"][data-search-id="${searchId}"]`);
    await expect(alertCard.getByTestId('saved-search-match-count')).toContainText('1 live match now', { timeout: 20_000 });
    await expect(alertCard).toContainText('Last alert');

    // 6) View results opens the saved search URL and shows the new matching listing.
    await alertCard.getByTestId('saved-search-results-link').click();
    await expect(page).toHaveURL(new RegExp(`q=${token}`));
    await expect(page.getByRole('heading', { name: /rent from verified partners/i })).toBeVisible({ timeout: 25_000 });
    await expect(page.getByText(listing.title).first()).toBeVisible({ timeout: 20_000 });

    // 7) Dedupe: suspending and reinstating the same listing never alerts twice.
    const platform = await loginAs(request, 'platform');
    const suspended = await apiPost(request, platform.token, `/marketplace/listings/${listing.id}/moderate`, {
      decision: 'suspend',
      reason: 'E2E dedupe check',
    });
    expect(suspended.status).toBe(201);
    const reinstated = await apiPost(request, platform.token, `/marketplace/listings/${listing.id}/moderate`, {
      decision: 'reinstate',
    });
    expect(reinstated.status).toBe(201);
    const afterReinstate = await apiGet(request, customer.token, '/portal/notifications?limit=50');
    const afterItems: any[] = Array.isArray(afterReinstate.body) ? afterReinstate.body : afterReinstate.body?.data ?? [];
    const duplicates = afterItems.filter(
      (n: any) => n.event === 'marketplace.search.matched' && String(n.message || '').includes(listing.title),
    );
    expect(duplicates).toHaveLength(1);

    // 8) Delete from the portal UI removes the saved search.
    await page.goto('/customer/marketplace/saved-searches', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: 'Saved searches' })).toBeVisible({ timeout: 25_000 });
    const deleteCard = page.locator(`[data-testid="saved-search-card"][data-search-id="${searchId}"]`);
    await expect(deleteCard).toBeVisible({ timeout: 20_000 });
    await deleteCard.getByRole('button', { name: 'Delete' }).click();
    await deleteCard.getByRole('button', { name: 'Confirm delete' }).click();
    await expect(page.locator(`[data-testid="saved-search-card"][data-search-id="${searchId}"]`)).toHaveCount(0, {
      timeout: 15_000,
    });
    await expect(page.getByText(/Deleted/i).first()).toBeVisible();

    // Cleanup the live listing so the demo catalog stays tidy.
    await apiPost(request, platform.token, `/marketplace/listings/${listing.id}/moderate`, {
      decision: 'suspend',
      reason: 'E2E cleanup',
    }).catch(() => undefined);
  });

  test('saved searches API enforces customer auth, validation and ownership', async ({ request }) => {
    const anon = await request.get(`${API_BASE}/portal/marketplace/saved-searches`);
    expect(anon.status()).toBe(401);

    const customer = await loginAs(request, 'customer');
    const badQuery = await apiPost(request, customer.token, '/portal/marketplace/saved-searches', {
      filters: { assetClass: 'bike' },
      query: '?q=<script>',
    });
    expect(badQuery.status).toBe(400);

    const emptyName = await apiPost(request, customer.token, '/portal/marketplace/saved-searches', {
      name: '   ',
      filters: { assetClass: 'bike' },
    });
    // Empty names fall back to a derived name on create rather than failing.
    expect([200, 201]).toContain(emptyName.status);
    const created = emptyName.body;
    expect(created?._id).toBeTruthy();
    expect(String(created.name || '').length).toBeGreaterThan(0);
    expect(created.alertsEnabled).toBe(true);

    const renameEmpty = await fetch(`${API_BASE}/portal/marketplace/saved-searches/${created._id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${customer.token}` },
      body: JSON.stringify({ name: '  ' }),
    });
    expect(renameEmpty.status).toBe(400);

    const removed = await fetch(`${API_BASE}/portal/marketplace/saved-searches/${created._id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${customer.token}` },
    });
    expect(removed.status).toBe(200);
    const list = await apiGet(request, customer.token, '/portal/marketplace/saved-searches');
    expect((list.body ?? []).some((s: any) => s._id === created._id)).toBe(false);
  });
});
