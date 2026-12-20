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

const addHours = (iso: string, hours: number) => new Date(new Date(iso).getTime() + hours * 3_600_000).toISOString();

async function quote(request: APIRequestContext, listingId: string, from: string, to: string) {
  const res = await request.post(`${API_BASE}/public/marketplace/quote`, {
    data: { listingId, from, to },
  });
  const body = await res.json().catch(() => ({}));
  return { status: res.status(), body };
}

/**
 * Keeps the requested duration while shifting the start day until a genuinely
 * free window is found (the demo car accumulates bookings over time).
 */
async function quoteAvailable(request: APIRequestContext, listingId: string, baseIso: string, hours: number) {
  let last = { status: 0, body: {} as any };
  for (let day = 0; day < 365; day += 1) {
    const from = addHours(baseIso, day * 24);
    for (let attempt = 0; attempt < 4; attempt += 1) {
      last = await quote(request, listingId, from, addHours(from, hours));
      if (last.status === 201) return last;
      // Throttler bursts under a full suite run: retry the same window
      // instead of advancing the day, then keep scanning only on real conflicts.
      if (last.status === 429) {
        await new Promise((resolve) => setTimeout(resolve, 1_500 * (attempt + 1)));
        continue;
      }
      break;
    }
  }
  return last;
}

/**
 * Phase 2: cheapest-combination pricing (week/month/hour buckets), duration
 * filters, pickup time for hourly and rate display with cheapest highlighted.
 */
test.describe('Marketplace rental pricing & duration (Phase 2)', () => {
  test('quotes 8 days as week + day, 40 days as month + week + 3 days and 3 hours hourly', async ({ request }) => {
    const rows = await liveListings(request);
    const car = rows.find(
      (r: any) =>
        r.assetClass === 'car' &&
        r.ratePlan?.dailyRate > 0 &&
        r.ratePlan?.weeklyRate > 0 &&
        r.ratePlan?.monthlyRate > 0 &&
        r.ratePlan?.hourlyRate > 0 &&
        r.ratePlan.weeklyRate < 7 * r.ratePlan.dailyRate &&
        r.ratePlan.monthlyRate < 30 * r.ratePlan.dailyRate,
    );
    test.skip(!car, 'No demo car with hourly/daily/weekly/monthly rates');

    // Probe far beyond the accumulated demo booking horizon (2027–2030) so
    // the 40-day window does not have to scan through saturated calendars.
    const baseDate = new Date(Date.now() + 2800 * 86_400_000).toISOString().slice(0, 10);
    const dayKey = (offset: number) =>
      new Date(new Date(`${baseDate}T04:00:00.000Z`).getTime() + offset * 86_400_000).toISOString().slice(0, 10);

    // 8 days = 1 week + 1 day, cheaper than 8 daily charges.
    const eightFrom = `${dayKey(0)}T04:00:00.000Z`;
    const eight = await quoteAvailable(request, car._id, eightFrom, 8 * 24);
    expect(eight.status).toBe(201);
    const eightBody = eight.body;
    expect(eightBody.rateBreakdown.map((b: any) => [b.mode, b.quantity])).toEqual([
      ['week', 1],
      ['day', 1],
    ]);
    const expectedEight = car.ratePlan.weeklyRate + car.ratePlan.dailyRate;
    expect(eightBody.subtotal).toBeCloseTo(expectedEight, 2);
    expect(eightBody.subtotal).toBeLessThan(8 * car.ratePlan.dailyRate);
    expect(eightBody.lineItems.map((l: any) => l.label).join(' | ')).toMatch(/\/week × 1 week/);
    expect(eightBody.lineItems.map((l: any) => l.label).join(' | ')).toMatch(/\/day × 1 day/);
    expect(eightBody.total).toBeCloseTo(Math.round(eightBody.subtotal * 1.18 * 100) / 100, 2);

    // 40 days = 1 month + 1 week + 3 days (30 + 7 + 3).
    const fortyFrom = `${dayKey(60)}T04:00:00.000Z`;
    const forty = await quoteAvailable(request, car._id, fortyFrom, 40 * 24);
    expect(forty.status).toBe(201);
    expect(forty.body.rateBreakdown.map((b: any) => [b.mode, b.quantity])).toEqual([
      ['month', 1],
      ['week', 1],
      ['day', 3],
    ]);
    expect(forty.body.subtotal).toBeCloseTo(
      car.ratePlan.monthlyRate + car.ratePlan.weeklyRate + 3 * car.ratePlan.dailyRate,
      2,
    );

    // 3 hours bills hourly (cheaper than a full day for this listing).
    const threeHours = await quoteAvailable(request, car._id, `${dayKey(0)}T10:00:00.000Z`, 3);
    expect(threeHours.status).toBe(201);
    expect(threeHours.body.hours).toBe(3);
    expect(threeHours.body.rateBreakdown).toEqual([
      expect.objectContaining({ mode: 'hour', quantity: 3, unitAmount: car.ratePlan.hourlyRate, amount: 3 * car.ratePlan.hourlyRate }),
    ]);
    expect(threeHours.body.subtotal).toBeCloseTo(3 * car.ratePlan.hourlyRate, 2);
  });

  test('duration filter narrows listings by rate mode and hourly reveals a pickup time field', async ({ page }) => {
    await page.goto('/marketplace?duration=weekly');
    await expect(page.getByRole('heading', { name: /rent from verified partners/i })).toBeVisible();
    await dismissCookies(page);
    const firstCard = page.locator('.mk-card').first();
    await expect(firstCard).toBeVisible({ timeout: 20_000 });
    // Weekly filter guarantees weekly rates on results; deep link opens filters.
    await expect(firstCard.locator('[data-rate-mode="weekly"]')).toBeVisible();
    await expect(page.locator('#mk-desktop-filters')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Remove Rental: Weekly' })).toBeVisible();

    const lengthGroup = page.getByRole('group', { name: 'Rental length' });
    await expect(lengthGroup).toBeVisible();
    await expect(lengthGroup.getByRole('button', { name: 'Any length' })).toBeVisible();

    // Switch to Hourly: URL updates, hourly rate chip appears, pickup time input shows.
    await lengthGroup.getByRole('button', { name: 'Hourly', exact: true }).click();
    await expect(page).toHaveURL(/duration=hourly/);
    await expect(firstCard.locator('[data-rate-mode="hourly"]')).toBeVisible({ timeout: 20_000 });
    const pickupTime = page.getByLabel('Pickup time');
    await expect(pickupTime).toBeVisible();
    await pickupTime.fill('09:30');
    await expect(page).toHaveURL(/fromTime=09/);
    await expect(page.getByRole('button', { name: 'Remove Pickup 09:30' })).toBeVisible();

    // Clear the rental length chip; pickup time disappears and filters reset.
    await page.getByRole('button', { name: 'Remove Rental: Hourly' }).click();
    await expect(page).not.toHaveURL(/duration=/);
    await expect(page.getByLabel('Pickup time')).toHaveCount(0);

    // Monthly filter returns only listings with a monthly rate.
    await page.goto('/marketplace?duration=monthly');
    await expect(page.locator('.mk-card').first()).toBeVisible({ timeout: 20_000 });
    await expect(page.locator('.mk-card').first().locator('[data-rate-mode="monthly"]')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Remove Rental: Monthly' })).toBeVisible();
  });

  test('listing cards and detail show every rate with the cheapest highlighted', async ({ page, request }) => {
    const rows = await liveListings(request);
    const car = rows.find(
      (r: any) =>
        r.assetClass === 'car' &&
        r.ratePlan?.hourlyRate > 0 &&
        r.ratePlan?.dailyRate > 0 &&
        r.ratePlan?.weeklyRate > 0 &&
        r.ratePlan?.monthlyRate > 0,
    );
    test.skip(!car, 'No demo car with all rates');
    const money = (n: number) => `₹${Number(n).toLocaleString('en-IN')}`;

    await page.goto('/marketplace?assetClass=car');
    await expect(page.getByRole('heading', { name: /rent from verified partners/i })).toBeVisible();
    await dismissCookies(page);
    const card = page.locator('.mk-card').filter({ hasText: car.title }).first();
    await expect(card).toBeVisible({ timeout: 20_000 });
    await expect(card.locator('[data-rate-mode="hourly"]')).toContainText(`${money(car.ratePlan.hourlyRate)}/hour`);
    await expect(card.locator('[data-rate-mode="daily"]')).toContainText(`${money(car.ratePlan.dailyRate)}/day`);
    await expect(card.locator('[data-rate-mode="weekly"]')).toContainText(`${money(car.ratePlan.weeklyRate)}/week`);
    await expect(card.locator('[data-rate-mode="monthly"]')).toContainText(`${money(car.ratePlan.monthlyRate)}/month`);
    // Monthly is the cheapest daily-equivalent for this listing and is highlighted.
    await expect(card.locator('[data-rate-mode="monthly"]')).toHaveAttribute('data-cheapest', 'true');

    await page.goto(`/marketplace/${car._id}`);
    await expect(page.getByRole('heading', { level: 1, name: car.title })).toBeVisible({ timeout: 25_000 });
    const rateChips = page.locator('[aria-label="Available rates"] [data-rate-mode]');
    await expect(rateChips).toHaveCount(4);
    await expect(page.locator('[aria-label="Available rates"] [data-rate-mode="monthly"]')).toHaveAttribute('data-cheapest', 'true');
    await expect(page.locator('[aria-label="Available rates"] [data-rate-mode="monthly"]')).toContainText(/best/i);
    await expect(page.locator('[aria-label="Available rates"] [data-rate-mode="daily"]')).not.toHaveAttribute('data-cheapest', 'true');
    // Rental terms include the hourly minimum.
    await expect(page.getByText(/Hourly minimum: 1 hour/i)).toBeVisible();
  });
});
