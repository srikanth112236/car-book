import { test, expect, type Page } from '@playwright/test';

test.use({ serviceWorkers: 'block' });

const NEAR_FIXTURE = {
  query: { lat: 12.9716, lng: 77.5946, radiusKm: 10, limit: 1, strategy: 'geo' },
  distanceBasis: 'straight-line-centroid',
  approximate: true,
  count: 1,
  items: [
    {
      pincode: '560001',
      lat: 12.971599,
      lng: 77.594563,
      distanceKm: 0,
      accuracyKm: 1,
      precision: 'post-office',
      source: 'indiapin-indi-post',
      h3r9: '8960145b483ffff',
    },
  ],
};

type GeoMock = { ok: true; lat: number; lng: number } | { ok: false; code: number; message: string };

async function mockGeolocation(page: Page, mock: GeoMock) {
  await page.addInitScript((payload) => {
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: {
        getCurrentPosition: (
          success: (position: { coords: { latitude: number; longitude: number; accuracy: number }; timestamp: number }) => void,
          error?: (err: { code: number; message: string }) => void,
        ) => {
          window.setTimeout(() => {
            if (payload.ok) {
              success({
                coords: { latitude: payload.lat, longitude: payload.lng, accuracy: 15 },
                timestamp: Date.now(),
              });
            } else if (error) {
              error({ code: payload.code, message: payload.message });
            }
          }, 0);
        },
      },
    });
  }, mock);
}

async function mockMarketplaceApi(page: Page) {
  const captured = { near: [] as string[], listings: [] as string[] };
  await page.route('**/api/v1/**', async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    if (path.endsWith('/public/marketplace/geo/pincodes/near')) {
      captured.near.push(url.toString());
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(NEAR_FIXTURE) });
    }
    if (path.endsWith('/public/marketplace/listings')) {
      captured.listings.push(url.toString());
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ rows: [], total: 0 }) });
    }
    if (path.endsWith('/public/marketplace/facets')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ assetClasses: [], price: { min: 0, max: 10000 }, flags: {}, priceBands: [] }),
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
    if (path.endsWith('/public/marketplace/rides')) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ rows: [], total: 0 }) });
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
  });
  return captured;
}

function listingHasParams(listingUrls: string[], expected: Record<string, string>) {
  return listingUrls.some((raw) => {
    const params = new URL(raw).searchParams;
    return Object.entries(expected).every(([key, value]) => params.get(key) === value);
  });
}

test.describe('marketplace geo radius chip + Near me (Chunk 1.3)', () => {
  test('Near me resolves the nearest PIN, toggles URL/API, radius chip updates and remove clears it', async ({ page }) => {
    await mockGeolocation(page, { ok: true, lat: 12.9716, lng: 77.5946 });
    const captured = await mockMarketplaceApi(page);

    await page.goto('/marketplace', { waitUntil: 'domcontentloaded' });
    const modeGroup = page.getByRole('group', { name: 'Search mode' });
    await expect(modeGroup.getByRole('button', { name: 'Find a vehicle' })).toBeVisible();
    await expect(modeGroup.getByRole('button', { name: 'Where are you going?' })).toBeVisible();
    await expect(modeGroup.getByRole('button', { name: 'One-way trip' })).toBeVisible();
    await expect(modeGroup.getByRole('button', { name: 'Round trip' })).toBeVisible();

    await page.getByRole('button', { name: 'Use my location' }).click();

    await expect(page.getByTestId('geo-radius-chip')).toContainText('560001 · +10 km');
    await expect.poll(() => new URL(page.url()).searchParams.get('pincode')).toBe('560001');
    const params = new URL(page.url()).searchParams;
    expect(params.get('lat')).toBe('12.9716');
    expect(params.get('lng')).toBe('77.5946');
    expect(params.get('radiusKm')).toBe('10');
    expect(captured.near).toHaveLength(1);
    const nearUrl = new URL(captured.near[0]);
    expect(nearUrl.searchParams.get('lat')).toBe('12.9716');
    expect(nearUrl.searchParams.get('lng')).toBe('77.5946');
    expect(nearUrl.searchParams.get('radiusKm')).toBe('10');
    expect(nearUrl.searchParams.get('strategy')).toBe('geo');

    // The listing API request carries the pincode + geo radius derived from the URL state.
    await expect
      .poll(() =>
        listingHasParams(captured.listings, {
          pincode: '560001',
          lat: '12.9716',
          lng: '77.5946',
          radiusKm: '10',
        }),
      )
      .toBe(true);

    // Changing the radius chip updates URL + API query.
    await page.getByRole('group', { name: 'Search radius' }).getByRole('button', { name: 'Radius 20 km' }).click();
    await expect(page.getByTestId('geo-radius-chip')).toContainText('560001 · +20 km');
    await expect.poll(() => new URL(page.url()).searchParams.get('radiusKm')).toBe('20');
    await expect
      .poll(() => listingHasParams(captured.listings, { pincode: '560001', lat: '12.9716', lng: '77.5946', radiusKm: '20' }))
      .toBe(true);

    // Removing the chip clears URL state and subsequent API calls.
    await page.getByRole('button', { name: /Remove location filter/ }).click();
    await expect(page.getByTestId('geo-radius-chip')).toHaveCount(0);
    const after = new URL(page.url()).searchParams;
    expect(after.get('pincode')).toBeNull();
    expect(after.get('lat')).toBeNull();
    expect(after.get('lng')).toBeNull();
    expect(after.get('radiusKm')).toBeNull();
    await expect
      .poll(() => {
        const last = captured.listings[captured.listings.length - 1];
        if (!last) return false;
        const p = new URL(last).searchParams;
        return !p.has('pincode') && !p.has('lat') && !p.has('lng') && !p.has('radiusKm');
      })
      .toBe(true);
  });

  test('permission denial is handled gracefully with manual pincode fallback', async ({ page }) => {
    await mockGeolocation(page, { ok: false, code: 1, message: 'User denied Geolocation' });
    const captured = await mockMarketplaceApi(page);

    await page.goto('/marketplace', { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Use my location' }).click();

    await expect(page.getByRole('alert')).toContainText(/permission was denied/i);
    const manual = page.getByRole('textbox', { name: 'Pincode (manual)' });
    await expect(manual).toBeFocused();
    // No geo state was written on denial.
    expect(new URL(page.url()).searchParams.get('lat')).toBeNull();
    expect(page.getByTestId('geo-radius-chip')).toHaveCount(0);

    await manual.fill('500081');
    await expect(page.getByTestId('geo-radius-chip')).toContainText('500081');
    expect(new URL(page.url()).searchParams.get('pincode')).toBe('500081');
    expect(new URL(page.url()).searchParams.get('lat')).toBeNull();
    await expect.poll(() => listingHasParams(captured.listings, { pincode: '500081' })).toBe(true);

    // Malformed manual PINs are rejected with an accessible error and do not corrupt the URL.
    await manual.fill('012345');
    await expect(page.getByRole('alert')).toContainText(/valid 6-digit Indian PIN/i);
    expect(new URL(page.url()).searchParams.get('pincode')).toBe('500081');
  });

  test('5th local-delivery tab stores Near me as pickup PIN + radius without showing vehicle results', async ({ page }) => {
    await mockGeolocation(page, { ok: true, lat: 12.9716, lng: 77.5946 });
    const captured = await mockMarketplaceApi(page);

    await page.goto('/marketplace', { waitUntil: 'domcontentloaded' });
    await page.getByRole('group', { name: 'Search mode' }).getByRole('button', { name: /Local delivery/ }).click();
    await expect(page).toHaveURL(/mode=delivery/);
    await expect(page.getByRole('heading', { name: /Local delivery ≤40 km/ })).toBeVisible();

    await page.getByRole('button', { name: 'Use my location' }).click();
    await expect.poll(() => new URL(page.url()).searchParams.get('pickupPincode')).toBe('560001');
    const params = new URL(page.url()).searchParams;
    expect(params.get('mode')).toBe('delivery');
    expect(params.get('lat')).toBe('12.9716');
    expect(params.get('lng')).toBe('77.5946');
    expect(params.get('radiusKm')).toBe('10');
    await expect(page.getByTestId('geo-radius-chip')).toContainText('560001 · +10 km');

    // Delivery mode never queries the vehicle listing API (no fake delivery results).
    expect(captured.listings.filter((raw) => new URL(raw).searchParams.get('mode') === 'delivery')).toHaveLength(0);
    expect(captured.near).toHaveLength(1);
  });
});
