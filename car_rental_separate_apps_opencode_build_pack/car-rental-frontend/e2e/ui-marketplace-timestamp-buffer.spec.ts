import { test, expect, type Page } from '@playwright/test';

test.use({ serviceWorkers: 'block' });

const BUFFER_MINUTES = 60;
const FACETS = {
  assetClasses: [],
  cities: [],
  price: { min: 1000, max: 5000 },
  priceBands: [
    { min: 1000, max: 1666, count: 1 },
    { min: 1666, max: 2333, count: 0 },
    { min: 2333, max: 3000, count: 0 },
    { min: 3000, max: 3666, count: 0 },
    { min: 3666, max: 4333, count: 0 },
    { min: 4333, max: 5000, count: 0 },
  ],
  priceBasis: {
    unit: 'day',
    allIn: false,
    step: 100,
    currency: 'INR',
    estimated: true,
    policy: { gstPct: 18, fuelPct: 10, bataPerDay: 500 },
    assumptions: ['Estimate only'],
  },
  total: 1,
  flags: { oneWay: 0, instantBook: 0 },
  durations: { hourly: 1, daily: 1, weekly: 1, monthly: 1 },
  bookingBufferMinutes: BUFFER_MINUTES,
};

const LISTING = {
  _id: 'listing-time-1',
  listingId: 'LST-TIME-1',
  title: 'Time Slot Car',
  assetClass: 'car',
  description: 'Available outside the buffer window',
  location: { city: 'Hyderabad', area: 'Gachibowli' },
  ratePlan: { dailyRate: 2500, hourlyRate: 300, weeklyRate: 14000, withDriver: false },
  effectiveDailyRate: 2500,
  images: [],
  trustFlags: [],
  instantBook: false,
  oneWay: { enabled: false, flatFee: 0 },
  depositAmount: 0,
  minDuration: 1,
  maxDuration: 30,
  minHours: 1,
  blockedDates: [],
  seller: { displayName: 'Demo Fleet', type: 'tenant', rating: 4.6 },
  status: 'live',
};

async function mockMarketplaceApi(page: Page) {
  const captured = { facets: [] as string[], listings: [] as string[] };
  await page.route('**/api/v1/**', async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    if (path.endsWith('/public/marketplace/facets')) {
      captured.facets.push(url.toString());
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(FACETS) });
    }
    if (path.endsWith('/public/marketplace/listings')) {
      captured.listings.push(url.toString());
      const from = url.searchParams.get('from') || '';
      // Simulate server-side buffer rejection: 09:30 pickup is within the 60-min
      // turnaround buffer of an existing booking, so no row is available.
      const blocked = from === '2027-02-10T09:30:00+05:30';
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(blocked ? { rows: [], total: 1 } : { rows: [LISTING], total: 1 }),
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

test.describe('timestamp-aware picker + booking buffer (Chunk 1.6)', () => {
  test('persists pickup/return times in URL + API timestamps, validates return after pickup and shows buffer note', async ({ page }) => {
    const captured = await mockMarketplaceApi(page);
    await page.goto('/marketplace?assetClass=car&fromDate=2027-02-10&toDate=2027-02-10&fromTime=18:00&toTime=09:30', {
      waitUntil: 'domcontentloaded',
    });

    const picker = page.locator('#mk-desktop-filters [data-testid="timestamp-range-picker"]');
    await expect(picker).toBeVisible();
    await expect(page.getByLabel('Pickup time')).toHaveValue('18:00');
    await expect(page.getByLabel('Return time')).toHaveValue('09:30');
    await expect(picker.getByTestId('booking-buffer-note')).toContainText('60-min turnaround buffer');
    await expect(picker.getByTestId('booking-window-error')).toContainText('Return must be after pickup time');
    // Invalid window is not sent as from/to filters (no bad API request).
    await expect
      .poll(() => captured.listings.some((raw) => {
        const p = new URL(raw).searchParams;
        return p.get('assetClass') === 'car' && !p.has('from') && !p.has('to');
      }))
      .toBe(true);

    // Fix return time: error clears, URL + listing/facets requests carry IST timestamps.
    await page.getByLabel('Return time').fill('20:00');
    await expect.poll(() => new URL(page.url()).searchParams.get('toTime')).toBe('20:00');
    await expect(picker.getByTestId('booking-window-error')).toHaveCount(0);
    await expect
      .poll(() => captured.listings.some((raw) => {
        const p = new URL(raw).searchParams;
        return p.get('from') === '2027-02-10T18:00:00+05:30' && p.get('to') === '2027-02-10T20:00:00+05:30';
      }))
      .toBe(true);
    await expect
      .poll(() => captured.facets.some((raw) => {
        const p = new URL(raw).searchParams;
        return p.get('from') === '2027-02-10T18:00:00+05:30' && p.get('to') === '2027-02-10T20:00:00+05:30';
      }))
      .toBe(true);
    await expect(page.getByRole('button', { name: 'Remove Pickup 18:00' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Remove Return 20:00' })).toBeVisible();
  });

  test('applying time range clears the error, persists return time and respects a buffered slot exclusion from the API', async ({ page }) => {
    const captured = await mockMarketplaceApi(page);
    await page.goto('/marketplace?assetClass=car&fromDate=2027-02-10&toDate=2027-02-10&fromTime=09:30&toTime=12:30', {
      waitUntil: 'domcontentloaded',
    });

    // 09:30 pickup sits in the mock server's turnaround buffer -> no results.
    await expect(page.getByRole('heading', { name: 'No Car listings match those filters' })).toBeVisible();
    await expect(page.getByText('Time Slot Car')).toHaveCount(0);
    await expect
      .poll(() => captured.listings.some((raw) => {
        const p = new URL(raw).searchParams;
        return p.get('from') === '2027-02-10T09:30:00+05:30' && p.get('to') === '2027-02-10T12:30:00+05:30';
      }))
      .toBe(true);
    await expect(page.getByTestId('booking-buffer-note').first()).toContainText('60-min turnaround buffer');

    // Move pickup past the buffer -> slot available and listing card appears.
    await page.getByLabel('Pickup time').fill('11:00');
    await expect.poll(() => new URL(page.url()).searchParams.get('fromTime')).toBe('11:00');
    await expect
      .poll(() => captured.listings.some((raw) => {
        const p = new URL(raw).searchParams;
        return p.get('from') === '2027-02-10T11:00:00+05:30' && p.get('to') === '2027-02-10T12:30:00+05:30';
      }))
      .toBe(true);
    await expect(page.getByText('Time Slot Car').first()).toBeVisible();
    await expect(page.getByRole('heading', { name: 'No Car listings match those filters' })).toHaveCount(0);
  });
});
