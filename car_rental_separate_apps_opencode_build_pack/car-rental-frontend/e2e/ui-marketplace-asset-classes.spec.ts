import { test, expect, type APIRequestContext, type Page } from '@playwright/test';
import { API_BASE, COMPANY_ID } from './helpers';
import { staffGoto, staffLogin } from './helpers/ui';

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
 * Phase 1: every asset class is first-class — class-specific listing fields,
 * class-aware filters/cards, class-aware detail specs and class-aware compare.
 */
test.describe('Marketplace asset classes (Phase 1)', () => {
  test('asset-specs API covers all ten classes and live catalog has supply for each', async ({ request }) => {
    const specRes = await request.get(`${API_BASE}/public/marketplace/asset-specs`);
    expect(specRes.ok()).toBeTruthy();
    const specBody = await specRes.json();
    const codes = specBody.assetClasses.map((c: any) => c.assetClass);
    expect(codes).toHaveLength(10);
    expect(codes).toEqual(
      expect.arrayContaining(['car', 'bike', 'threeWheeler', 'tempo', 'bus', 'truck', 'trailer', 'jcb', 'crane', 'equipment']),
    );
    const truck = specBody.assetClasses.find((c: any) => c.assetClass === 'truck');
    expect(truck.fields.map((f: any) => f.key)).toContain('tonnage');
    expect(truck.fields.map((f: any) => f.key)).not.toContain('seats');
    const jcb = specBody.assetClasses.find((c: any) => c.assetClass === 'jcb');
    expect(jcb.fields.map((f: any) => f.key)).toEqual(
      expect.arrayContaining(['bucketCapacity', 'maxLiftHeight', 'operatorIncluded']),
    );

    const rows = await liveListings(request);
    const liveClasses = new Set(rows.map((r: any) => r.assetClass));
    test.skip(liveClasses.size < 10, 'Run scripts/seed-marketplace-classes.js to populate all classes');
    for (const code of codes) expect(liveClasses.has(code)).toBe(true);
  });

  test('truck compare shows Tonnage and hides Seats; JCB detail shows bucket, lift and operator', async ({ page, request }) => {
    const rows = await liveListings(request);
    const trucks = rows.filter((r: any) => r.assetClass === 'truck');
    const jcb = rows.find((r: any) => r.assetClass === 'jcb');
    test.skip(trucks.length < 2 || !jcb, 'Truck and JCB demo listings are not seeded');
    expect(trucks[0].specs?.tonnage).toBeGreaterThan(0);

    await page.goto(`/marketplace?compare=${trucks[0]._id},${trucks[1]._id}`);
    await expect(page.getByRole('heading', { name: /rent from verified partners/i })).toBeVisible();
    await dismissCookies(page);
    await page.getByRole('button', { name: /^Compare 2$/ }).click();
    const dialog = page.getByRole('dialog', { name: 'Compare vehicles' });
    await expect(dialog).toBeVisible({ timeout: 15_000 });
    await expect(dialog.locator('th', { hasText: /^Tonnage \(t\)$/ }).first()).toBeVisible();
    await expect(dialog.locator('th', { hasText: /^Body type$/ }).first()).toBeVisible();
    await expect(dialog.locator('th', { hasText: /^Fuel type$/ }).first()).toBeVisible();
    await expect(dialog.locator('th', { hasText: /^Seats$/ })).toHaveCount(0);
    // Truck tonnage values come from the class specs.
    await expect(dialog.locator('td', { hasText: /^7\.5$/ }).first()).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();

    // Truck detail renders class specs and no Seats card.
    await page.goto(`/marketplace/${trucks[0]._id}`);
    await expect(page.getByRole('heading', { level: 1, name: trucks[0].title })).toBeVisible({ timeout: 25_000 });
    await expect(page.locator('dt', { hasText: /^Tonnage$/ })).toBeVisible();
    await expect(page.locator('dt', { hasText: /^Body type$/ })).toBeVisible();
    await expect(page.locator('dt', { hasText: /^Seats$/ })).toHaveCount(0);
    await expect(page.locator('dd', { hasText: /^7\.5 t$/ })).toBeVisible();

    // JCB detail renders bucket capacity, lift height and operator instead of seats.
    await page.goto(`/marketplace/${jcb._id}`);
    await expect(page.getByRole('heading', { level: 1, name: jcb.title })).toBeVisible({ timeout: 25_000 });
    await expect(page.locator('dt', { hasText: /^Bucket capacity$/ })).toBeVisible();
    await expect(page.locator('dt', { hasText: /^Max lift height$/ })).toBeVisible();
    await expect(page.locator('dt', { hasText: /^Operator included$/ })).toBeVisible();
    await expect(page.locator('dd', { hasText: /^0\.9 m³$/ })).toBeVisible();
    await expect(page.locator('dd', { hasText: /^Yes$/ })).toBeVisible();
    await expect(page.locator('dt', { hasText: /^Seats$/ })).toHaveCount(0);
  });

  test('truck filter shows class spec chips, and a zero-result class gets a class-aware empty state', async ({ page }) => {
    await page.goto('/marketplace?assetClass=truck');
    await expect(page.getByRole('heading', { name: /rent from verified partners/i })).toBeVisible();
    await dismissCookies(page);
    const truckCard = page.locator('.mk-card').first();
    await expect(truckCard).toBeVisible({ timeout: 20_000 });
    await expect(truckCard).toContainText('7.5 t');
    await expect(truckCard).toContainText('Open');
    await expect(truckCard).not.toContainText(/\bseats\b/i);

    // Zero-result class shows class icon, hint and class spec chips.
    await page.goto('/marketplace?assetClass=jcb&city=Chennai');
    await expect(page.getByRole('heading', { name: 'No JCB listings match those filters' })).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.getByText(/JCBs and excavators are usually booked per day or week/i)).toBeVisible();
    await expect(page.getByText('Bucket capacity', { exact: true })).toBeVisible();
    await expect(page.getByText('Max lift height', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Clear all filters' }).click();
    await expect(page.locator('.mk-card').first()).toBeVisible({ timeout: 20_000 });
  });

  test('vendor listing form renders class-specific fields and creates a truck draft with specs', async ({ page }) => {
    const title = `E2E truck ${Date.now().toString(36)}`;
    await staffLogin(page, 'vendor');
    await staffGoto(page, 'vendor', '/vendor/listings');
    await expect(page.getByRole('heading', { name: /marketplace listings/i })).toBeVisible({ timeout: 25_000 });

    await page.getByRole('button', { name: /\+ New listing/i }).click();
    // Car is the default class.
    await expect(page.getByLabel(/^Seats/)).toBeVisible();
    await expect(page.getByLabel(/^Fuel type/)).toBeVisible();

    // Switching to JCB swaps fields.
    await page.getByLabel('Asset category').selectOption('jcb');
    await expect(page.getByLabel(/^Bucket capacity/)).toBeVisible();
    await expect(page.getByLabel(/^Max lift height/)).toBeVisible();
    await expect(page.getByLabel(/^Operator included/)).toBeVisible();
    await expect(page.getByLabel(/^Seats/)).toHaveCount(0);

    // Switching to Truck shows Tonnage and hides Seats.
    await page.getByLabel('Asset category').selectOption('truck');
    await expect(page.getByLabel(/^Tonnage \(t\)/)).toBeVisible();
    await expect(page.getByLabel(/^Body type/)).toBeVisible();
    await expect(page.getByLabel(/^Seats/)).toHaveCount(0);

    await page.getByLabel(/Title/).fill(title);
    await page.getByLabel(/^City/).fill('Hyderabad');
    await page.getByLabel(/^Tonnage \(t\)/).fill('7.5');
    await page.getByLabel(/^Body type/).selectOption('Open');
    await page.getByLabel(/^Fuel type/).selectOption('Diesel');
    await page.getByLabel(/^Transmission/).selectOption('Manual');
    await page.getByLabel(/^Daily rate/).fill('4800');
    await page.getByLabel(/^Weekly rate/).fill('26000');
    await page.getByRole('button', { name: 'Create draft' }).click();
    await expect(page.getByText('Listing created as a draft')).toBeVisible({ timeout: 15_000 });

    let row = page.getByTestId('vendor-listing-row').filter({ hasText: title }).first();
    await expect(row).toContainText('Truck / lorry');
    await expect(row).toContainText('7.5 t · Open · Diesel');
    await expect(row).toContainText('₹4800/day');
    await expect(row).toContainText('₹26000/week');

    // Re-open in edit mode: class fields and values are hydrated from specs.
    await row.getByRole('button', { name: 'Edit' }).click();
    await expect(page.getByLabel(/^Tonnage \(t\)/)).toHaveValue('7.5');
    await expect(page.getByLabel(/^Body type/)).toHaveValue('Open');
    await page.getByRole('button', { name: 'Close' }).click();

    page.once('dialog', (d) => d.accept());
    row = page.getByTestId('vendor-listing-row').filter({ hasText: title }).first();
    await row.getByRole('button', { name: 'Delete' }).click();
    await expect(page.getByTestId('vendor-listing-row').filter({ hasText: title })).toHaveCount(0, { timeout: 15_000 });
  });
});
