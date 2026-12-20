import { test, expect, type Page } from '@playwright/test';

test.use({ serviceWorkers: 'block' });

function listing(id: string, title: string, distanceKm: number, etaMinutes: number) {
  return {
    _id: id,
    listingId: `LST-${id}`,
    title,
    assetClass: 'car',
    location: { city: 'Hyderabad', area: 'Gachibowli' },
    ratePlan: { dailyRate: 2500, withDriver: false },
    effectiveDailyRate: 2500,
    images: [],
    status: 'live',
    instantBook: false,
    trustFlags: ['zero_deposit'],
    readiness: { rcVerified: false, zeroDeposit: true, freeCancellation: true, liveGps: false, instantBook: false },
    blockedDates: [],
    seller: { displayName: 'Demo Fleet', type: 'tenant', rating: 4.6 },
    distanceKm,
    straightLineKm: Number((distanceKm / 1.25).toFixed(2)),
    etaMinutes,
    etaApproximate: true,
    etaSource: 'haversine-road-estimate',
    distanceBasis: 'road-estimate',
    ranking: {
      score: Number((1 - distanceKm / 40).toFixed(4)),
      factors: { eta: Number((1 - distanceKm / 40).toFixed(4)), priceFit: 1, availability: 1, rating: 0.92, trust: 0.2, instantBook: 0, responseSla: 0 },
    },
  };
}

const NEAR = listing('near-1', 'Near Creta', 2.1, 6);
const FAR = listing('far-2', 'Far Fortuner', 7.4, 20);

async function mockMarketplaceApi(page: Page) {
  const captured = { listings: [] as string[], facets: [] as string[] };
  await page.route('**/api/v1/**', async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    if (path.endsWith('/public/marketplace/listings')) {
      captured.listings.push(url.toString());
      const sort = url.searchParams.get('sort');
      const rows = sort === 'nearby' ? [NEAR, FAR] : [FAR, NEAR];
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          rows,
          total: 2,
          page: 1,
          limit: 24,
          rankingMeta: {
            strategy: sort === 'nearby' ? 'nearby' : 'recommended',
            origin: { lat: 12.9716, lng: 77.5946, radiusKm: 10 },
            approximate: true,
            etaBasis: 'road-estimate',
            etaSources: ['haversine-road-estimate'],
            weights: { eta: 0.3, priceFit: 0.2, availability: 0.15, rating: 0.15, trust: 0.1, instantBook: 0.05, responseSla: 0.05 },
          },
        }),
      });
    }
    if (path.endsWith('/public/marketplace/facets')) {
      captured.facets.push(url.toString());
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          assetClasses: [{ code: 'car', count: 2 }],
          cities: ['Hyderabad'],
          price: { min: 2000, max: 3000 },
          priceBands: [],
          total: 2,
          flags: { oneWay: 0, instantBook: 0 },
          durations: { hourly: 0, daily: 2, weekly: 0, monthly: 0 },
          distanceBands: [
            { id: '0-2', label: '0–2 km', minKm: 0, maxKm: 2, count: 0, approximate: true },
            { id: '2-5', label: '2–5 km', minKm: 2, maxKm: 5, count: 1, approximate: true },
            { id: '5-10', label: '5–10 km', minKm: 5, maxKm: 10, count: 1, approximate: true },
            { id: '10-20', label: '10–20 km', minKm: 10, maxKm: 20, count: 0, approximate: true },
            { id: '20-40', label: '20–40 km', minKm: 20, maxKm: 40, count: 0, approximate: true },
          ],
          distanceBasis: 'haversine-road-estimate',
          distanceApproximate: true,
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
    if (path.endsWith('/public/marketplace/suggest')) {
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

test.describe('geo / road-ETA ranking + approximate labels (Chunk 1.9)', () => {
  test('renders labelled approximate distance/ETA, sends geo params and switches recommended/nearby/price sort', async ({ page }) => {
    const captured = await mockMarketplaceApi(page);
    await page.goto('/marketplace?lat=12.9716&lng=77.5946&radiusKm=10&pincode=560001', {
      waitUntil: 'domcontentloaded',
    });

    // Initial geo search uses ranked recommended endpoint params.
    await expect
      .poll(() => captured.listings.some((raw) => {
        const p = new URL(raw).searchParams;
        return p.get('lat') === '12.9716' && p.get('lng') === '77.5946' && p.get('radiusKm') === '10' && !p.has('sort');
      }))
      .toBe(true);

    const etaBadges = page.getByTestId('listing-eta');
    await expect(etaBadges).toHaveCount(2);
    await expect(etaBadges.first()).toContainText('Approx. 7.4 km · 20 min');
    await expect(etaBadges.first()).toHaveAttribute('title', /Approximate road estimate/);
    // Approximate marker is explicit, not hidden or inferred as live ETA.
    await expect(etaBadges.first()).toContainText('Approx.');

    const sortGroup = page.getByRole('group', { name: 'Sort listings' });
    await expect(sortGroup.getByRole('button', { name: 'Recommended' })).toBeVisible();
    const nearestChip = sortGroup.getByRole('button', { name: 'Nearest' });
    await expect(nearestChip).toBeVisible();
    await nearestChip.click();

    await expect.poll(() => new URL(page.url()).searchParams.get('sort')).toBe('nearby');
    await expect
      .poll(() => captured.listings.some((raw) => {
        const p = new URL(raw).searchParams;
        return p.get('sort') === 'nearby' && p.get('lat') === '12.9716' && p.get('lng') === '77.5946';
      }))
      .toBe(true);
    await expect(nearestChip).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('button', { name: 'Remove Nearest first' })).toBeVisible();
    // Mock returns the near listing first for nearby sort; both cards keep approximate labels.
    const cards = page.locator('[data-listing-card]');
    await expect(cards.first()).toContainText('Near Creta');
    await expect(cards.first().getByTestId('listing-eta')).toContainText('Approx. 2.1 km · 6 min');
    await expect(cards.nth(1).getByTestId('listing-eta')).toContainText('Approx. 7.4 km · 20 min');

    // Explicit price sort keeps geo distance/ETA labels and updates the request.
    await sortGroup.getByRole('button', { name: 'Price ↑' }).click();
    await expect.poll(() => new URL(page.url()).searchParams.get('sort')).toBe('price_asc');
    await expect
      .poll(() => captured.listings.some((raw) => new URL(raw).searchParams.get('sort') === 'price_asc'))
      .toBe(true);
    await expect(page.getByTestId('listing-eta')).toHaveCount(2);
    await expect(page.getByRole('button', { name: 'Remove Nearest first' })).toHaveCount(0);
  });
});
