import { test, expect, type Page } from '@playwright/test';

test.use({ serviceWorkers: 'block' });

const POLICY = { gstPct: 18, fuelPct: 10, bataPerDay: 500 };
const ASSUMPTIONS = [
  'Estimate only - final payable amount is confirmed by the signed booking quote.',
  'GST 18% applied on base + estimated fuel + driver bata.',
];

function bandsFor(min: number, max: number) {
  const span = (max - min) / 6;
  return Array.from({ length: 6 }, (_, i) => ({
    min: Math.round(min + i * span),
    max: Math.round(min + (i + 1) * span),
    count: 2,
  }));
}

function facetsFor(unit: string, allIn: boolean) {
  let min = 1000;
  let max = 5000;
  let step = 100;
  if (unit === 'hour') {
    step = 10;
    min = allIn ? 320 : 120;
    max = allIn ? 730 : 600;
  } else if (unit === 'week') {
    step = 500;
    min = allIn ? 1500 : 1200;
    max = allIn ? 5000 : 4500;
  } else if (unit === 'month') {
    step = 1000;
    min = 4500;
    max = 18000;
  } else if (unit === 'trip') {
    step = 100;
    min = allIn ? 1800 : 1500;
    max = allIn ? 4200 : 3500;
  } else if (allIn) {
    min = 2500;
    max = 5800;
  }
  return {
    assetClasses: [],
    cities: [],
    price: { min, max },
    priceBands: bandsFor(min, max),
    priceBasis: {
      unit,
      allIn,
      step,
      currency: 'INR',
      estimated: true,
      policy: POLICY,
      assumptions: ASSUMPTIONS,
    },
    total: 0,
    flags: { oneWay: 0, instantBook: 0 },
    durations: { hourly: 0, daily: 0, weekly: 0, monthly: 0 },
  };
}

async function mockMarketplaceApi(page: Page) {
  const captured = { facets: [] as string[], listings: [] as string[] };
  await page.route('**/api/v1/**', async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    if (path.endsWith('/public/marketplace/facets')) {
      captured.facets.push(url.toString());
      const unit = url.searchParams.get('priceUnit') || 'day';
      const allIn = ['1', 'true'].includes(url.searchParams.get('allIn') || '');
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(facetsFor(unit, allIn)) });
    }
    if (path.endsWith('/public/marketplace/listings')) {
      captured.listings.push(url.toString());
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          rows: [
            {
              _id: 'listing-1',
              listingId: 'LST-1',
              title: 'Swift All-In Estimate',
              assetClass: 'car',
              location: { city: 'Hyderabad', area: 'Gachibowli' },
              ratePlan: { dailyRate: 2500, hourlyRate: 300, withDriver: false },
              effectiveDailyRate: 2500,
              status: 'live',
              priceEstimate: {
                unit: 'day',
                currency: 'INR',
                baseRate: 2500,
                baseSource: 'rate',
                withDriver: false,
                fuelEstimate: 250,
                driverBata: 0,
                gstPct: 18,
                gstAmount: 495,
                subtotal: 2750,
                total: 3245,
                allIn: true,
                appliedTotal: 3245,
                estimated: true,
                assumptions: ASSUMPTIONS,
              },
            },
          ],
          total: 1,
        }),
      });
    }
    if (path.endsWith('/public/marketplace/segments')) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
    }
    if (path.endsWith('/public/marketplace/locations')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ countries: [], states: [], cities: [], popularPincodes: [] }),
      });
    }
    if (path.includes('/public/marketplace/suggest')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ categories: [], places: [], cities: [], pincodes: [], localities: [], vehicles: [], countries: [], states: [] }),
      });
    }
    if (path.endsWith('/public/marketplace/pincodes')) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ rows: [], total: 0 }) });
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
  });
  return captured;
}

async function setRangeValue(page: Page, label: string, value: string) {
  const input = page.getByLabel(label);
  await input.evaluate((el: HTMLInputElement, next: string) => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    setter.call(el, next);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }, value);
}

test.describe('all-in price histogram + unit switching + GST/bata toggle (Chunk 1.5)', () => {
  test('unit switching updates URL, facets API and slider histogram bounds; all-in toggle adds GST + fuel + bata', async ({ page }) => {
    const captured = await mockMarketplaceApi(page);
    await page.goto('/marketplace', { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Filters', exact: true }).click();

    const panel = page.getByTestId('price-panel');
    await expect(panel).toBeVisible();
    // Default day/base: unit chips and clean URL (day omitted).
    const unitGroup = panel.getByRole('group', { name: 'Price unit' });
    for (const label of ['/hr', '/day', '/wk', '/mo', '/trip']) {
      await expect(unitGroup.getByRole('button', { name: `Price per ${label.slice(1)}` })).toBeVisible();
    }
    await expect(page.getByTestId('price-unit-day')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByLabel('Minimum price')).toHaveValue('1000');
    await expect(page.getByLabel('Maximum price')).toHaveValue('5000');
    await expect(panel.getByText(/Prices in INR \/day · Base rental/)).toBeVisible();
    await expect(panel.getByTestId('price-allin-toggle')).toHaveAttribute('aria-pressed', 'false');
    await expect(page).not.toHaveURL(/priceUnit|allIn/);

    // Switch to hourly: URL + API + slider bounds/histogram update.
    await page.getByTestId('price-unit-hour').click();
    await expect(page).toHaveURL(/priceUnit=hour/);
    await expect.poll(() => captured.facets.some((raw) => new URL(raw).searchParams.get('priceUnit') === 'hour')).toBe(true);
    await expect(page.getByLabel('Minimum price')).toHaveValue('120');
    await expect(page.getByLabel('Maximum price')).toHaveValue('600');
    await expect(panel.getByText(/Prices in INR \/hr · Base rental/)).toBeVisible();
    await expect(page.getByTestId('price-slider')).toContainText('/hr');

    // Toggle all-in: URL allIn=1, API includes priceUnit=hour&allIn=1, bounds shift to all-in numbers.
    await page.getByTestId('price-allin-toggle').click();
    await expect(page).toHaveURL(/allIn=1/);
    await expect.poll(() => captured.facets.some((raw) => {
      const p = new URL(raw).searchParams;
      return p.get('priceUnit') === 'hour' && p.get('allIn') === '1';
    })).toBe(true);
    await expect(page.getByLabel('Minimum price')).toHaveValue('320');
    await expect(page.getByLabel('Maximum price')).toHaveValue('730');
    await expect(panel.getByText(/Prices in INR \/hr · All-in estimate \(GST \+ fuel \+ driver bata\)/)).toBeVisible();
    await expect(panel.getByTestId('price-assumptions')).toContainText('GST 18% + fuel ≈10% + driver bata ₹500/day');
    await expect(page.getByText('Incl. GST + Fuel/Driver Bata').first()).toBeVisible();
    await expect(panel.getByTestId('price-allin-toggle')).toHaveAttribute('aria-pressed', 'true');

    // Switch to weekly while all-in stays on; bounds/step update and /week request carries both params.
    await page.getByTestId('price-unit-week').click();
    await expect(page).toHaveURL(/priceUnit=week/);
    await expect.poll(() => captured.facets.some((raw) => {
      const p = new URL(raw).searchParams;
      return p.get('priceUnit') === 'week' && p.get('allIn') === '1';
    })).toBe(true);
    await expect(page.getByLabel('Minimum price')).toHaveValue('1500');
    await expect(page.getByLabel('Maximum price')).toHaveValue('5000');

    // Back to default day: priceUnit removed from URL, allIn retained, bounds use all-in day facet.
    await page.getByTestId('price-unit-day').click();
    await expect(page).not.toHaveURL(/priceUnit=/);
    await expect(page).toHaveURL(/allIn=1/);
    await expect(page.getByLabel('Minimum price')).toHaveValue('2500');
    await expect(page.getByLabel('Maximum price')).toHaveValue('5800');
    await expect.poll(() => captured.facets.some((raw) => {
      const p = new URL(raw).searchParams;
      return !p.has('priceUnit') && p.get('allIn') === '1';
    })).toBe(true);
  });

  test('applying a slider range filters in the selected all-in basis and sends no hidden-charge numbers to the API', async ({ page }) => {
    const captured = await mockMarketplaceApi(page);
    await page.goto('/marketplace', { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Filters', exact: true }).click();

    await page.getByTestId('price-allin-toggle').click();
    await expect.poll(() => captured.facets.some((raw) => new URL(raw).searchParams.get('allIn') === '1')).toBe(true);
    await expect(page.getByLabel('Minimum price')).toHaveValue('2500');
    await expect(page.getByLabel('Maximum price')).toHaveValue('5800');

    // Move the max handle to 4500 (all-in day values) and apply.
    await setRangeValue(page, 'Maximum price', '4500');
    const apply = page.getByTestId('price-apply-button');
    await expect(apply).toHaveText('Apply price');
    await expect(apply).toBeEnabled();
    await apply.click();

    await expect.poll(() => {
      const p = new URL(page.url()).searchParams;
      return `${p.get('minPrice')}|${p.get('maxPrice')}|${p.get('allIn')}`;
    }).toBe('2500|4500|1');
    await expect
      .poll(() => captured.listings.some((raw) => {
        const p = new URL(raw).searchParams;
        return p.get('allIn') === '1' && p.get('minPrice') === '2500' && p.get('maxPrice') === '4500';
      }))
      .toBe(true);
    await expect(apply).toHaveText('Price applied');
    await expect(page.getByText(/₹2500–₹4500 \/day all-in/).first()).toBeVisible();

    // Removing the price chip keeps the all-in toggle and clears only the min/max range.
    await page.getByRole('button', { name: /Remove ₹2500–₹4500 \/day all-in/ }).click();
    await expect(page).not.toHaveURL(/minPrice|maxPrice/);
    await expect(page).toHaveURL(/allIn=1/);
    await expect
      .poll(() => {
        const last = captured.listings[captured.listings.length - 1];
        if (!last) return false;
        const p = new URL(last).searchParams;
        return p.get('allIn') === '1' && !p.has('minPrice') && !p.has('maxPrice');
      })
      .toBe(true);
  });
});
