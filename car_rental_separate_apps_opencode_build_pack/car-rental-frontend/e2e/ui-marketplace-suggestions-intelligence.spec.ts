import { test, expect, type Page } from '@playwright/test';

test.use({ serviceWorkers: 'block' });

const FACETS = {
  assetClasses: [],
  cities: [],
  price: { min: 0, max: 0 },
  priceBands: [],
  total: 0,
  flags: { oneWay: 0, instantBook: 0 },
  durations: { hourly: 0, daily: 0, weekly: 0, monthly: 0 },
};

function cityRow(name: string, state: string, matchType: string, matchedAlias?: string) {
  return {
    id: name.toLowerCase(),
    name,
    value: name,
    state,
    stateCode: '',
    country: 'India',
    countryCode: 'IN',
    tier: 'metro',
    match: 'name',
    matchType,
    ...(matchedAlias ? { matchedAlias } : {}),
    score: matchType === 'fuzzy' ? 3.3 : 0.2,
    matchedLocalities: [],
    matchedOutskirts: [],
  };
}

function pincodeRow(pincode: string, city: string, state: string, extra: Record<string, any> = {}) {
  return {
    pincode,
    label: pincode,
    value: pincode,
    state,
    stateCode: '',
    district: city,
    city,
    cityId: city.toLowerCase(),
    areaType: 'urban',
    places: [city],
    hint: `${city}, ${state} · Urban`,
    ...extra,
  };
}

function suggestPayload(q: string) {
  const base = {
    countries: [],
    states: [],
    cities: [] as any[],
    pincodes: [] as any[],
    localities: [] as any[],
    outskirts: [] as any[],
    vehicles: [] as any[],
    categories: [] as any[],
    places: [] as any[],
    ranked: [] as any[],
  };
  if (/^(bangalre|bangalore|bengaluru|बेंगलुरु|बेंग)/i.test(q)) {
    const regional = /^बेंग/.test(q);
    const typo = q.toLowerCase() === 'bangalre';
    const matchType = regional || q.toLowerCase() === 'bangalore' ? 'alias' : typo ? 'fuzzy' : 'exact';
    const matchedAlias = regional ? 'बेंगलुरु' : q.toLowerCase() === 'bengaluru' ? undefined : 'Bangalore';
    return {
      ...base,
      cities: [cityRow('Bengaluru', 'Karnataka', matchType, matchedAlias)],
      pincodes: [
        pincodeRow('560001', 'Bengaluru', 'Karnataka', {
          matchType: 'alias',
          matchNote: regional ? 'Matched: बेंगलुरु' : 'Matched: Bangalore',
          score: 1,
        }),
        pincodeRow('560002', 'Bengaluru', 'Karnataka', { matchType: 'alias', matchNote: 'Matched: Bangalore', score: 1 }),
      ],
      places: ['Bengaluru'],
      ranked: [{ kind: 'city', label: 'Bengaluru', value: 'Bengaluru', score: 0.2, matchType }],
      didYouMean: 'Bengaluru',
    };
  }
  if (/^(mubmai|mumbai|bombay)/i.test(q)) {
    const typo = q.toLowerCase() === 'mubmai';
    return {
      ...base,
      cities: [cityRow('Mumbai', 'Maharashtra', typo ? 'fuzzy' : 'alias', typo ? 'Bombay' : undefined)],
      pincodes: [
        pincodeRow('400001', 'Mumbai', 'Maharashtra', {
          matchType: typo ? 'fuzzy' : 'alias',
          matchNote: 'Matched: Bombay',
          score: 1,
        }),
      ],
      places: ['Mumbai'],
      ranked: [{ kind: 'city', label: 'Mumbai', value: 'Mumbai', score: typo ? 3.3 : 0.2, matchType: typo ? 'fuzzy' : 'alias' }],
      didYouMean: 'Mumbai',
    };
  }
  if (/^(gachiboli|gachibowli)/i.test(q)) {
    return {
      ...base,
      cities: [
        {
          ...cityRow('Hyderabad', 'Telangana', 'fuzzy'),
          match: 'local',
          matchedLocalities: ['Gachibowli'],
        },
      ],
      localities: [
        { name: 'Gachibowli', value: 'Gachibowli', city: 'Hyderabad', state: 'Telangana', country: 'India', score: 3.1, matchType: 'fuzzy' },
      ],
      pincodes: [
        pincodeRow('500032', 'Hyderabad', 'Telangana', {
          places: ['Gachibowli'],
          matchType: 'fuzzy',
          matchNote: 'Post office: Gachibowli',
          score: 3.3,
        }),
      ],
      places: ['Hyderabad'],
      ranked: [
        { kind: 'locality', label: 'Gachibowli', value: 'Gachibowli', score: 3.1, matchType: 'fuzzy' },
        { kind: 'pincode', label: '500032', value: '500032', score: 3.3, matchType: 'fuzzy' },
      ],
    };
  }
  if (/^truk/i.test(q)) {
    return {
      ...base,
      categories: [{ code: 'truck', label: 'Truck / lorry', matchType: 'fuzzy', score: 3.1 }],
      ranked: [{ kind: 'category', label: 'Truck / lorry', value: 'truck', score: 3.1, matchType: 'fuzzy' }],
    };
  }
  if (q === '560001') {
    return {
      ...base,
      pincodes: [pincodeRow('560001', 'Bengaluru', 'Karnataka', { score: 0 })],
      places: ['Bengaluru'],
      ranked: [{ kind: 'pincode', label: '560001', value: '560001', score: 0, matchType: 'exact' }],
    };
  }
  return base;
}

async function mockMarketplaceApi(page: Page) {
  await page.route('**/api/v1/**', async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    if (path.endsWith('/public/marketplace/facets')) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(FACETS) });
    }
    if (path.endsWith('/public/marketplace/listings')) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ rows: [], total: 0 }) });
    }
    if (path.endsWith('/public/marketplace/suggest')) {
      const q = (url.searchParams.get('q') || '').trim();
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(suggestPayload(q)) });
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
    if (path.endsWith('/public/marketplace/pincodes')) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ rows: [], total: 0 }) });
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
  });
}

test.describe('suggestions intelligence (Chunk 1.8)', () => {
  test('ranks alias and typo city suggestions with correction hints and selects canonical city in URL', async ({ page }) => {
    await mockMarketplaceApi(page);
    await page.goto('/marketplace', { waitUntil: 'domcontentloaded' });
    const combo = page.getByPlaceholder(/Search cars, buses/i);
    const listbox = page.getByRole('listbox', { name: 'Search suggestions' });
    await combo.waitFor();

    // Typo of Bangalore -> canonical Bengaluru with typo-match hint.
    await combo.fill('bangalre');
    await expect(listbox).toContainText('Cities');
    const bengaluru = listbox.getByRole('option', { name: 'Bengaluru', exact: true });
    await expect(bengaluru).toBeVisible();
    await expect(listbox).toContainText('Matched "Bangalore" · Karnataka, India');
    await expect(listbox).toContainText('Pincodes & post offices');
    await expect(listbox).toContainText('Matched: Bangalore');
    await bengaluru.click();
    await expect(page).toHaveURL(/city=Bengaluru/);
    await expect(page.getByRole('button', { name: 'Remove 📍 Bengaluru' })).toBeVisible();

    // Common alias stress case: Bombay/Mumbai with typo roof `mubmai`.
    await combo.fill('mubmai');
    const mumbai = listbox.getByRole('option', { name: 'Mumbai', exact: true });
    await expect(mumbai).toBeVisible();
    await expect(listbox).toContainText('Matched "Bombay" · Maharashtra, India');
    await mumbai.click();
    await expect(page).toHaveURL(/city=Mumbai/);
    await expect(page).not.toHaveURL(/city=Bengaluru/);
    await expect(page.getByRole('button', { name: 'Remove 📍 Mumbai' })).toBeVisible();

    // Hindi regional alias resolves to the same canonical city.
    await combo.fill('बेंगलुरु');
    const regional = listbox.getByRole('option', { name: 'Bengaluru', exact: true });
    await expect(regional).toBeVisible();
    await expect(listbox).toContainText('Also "बेंगलुरु" · Karnataka, India');
    await regional.click();
    await expect(page).toHaveURL(/city=Bengaluru/);
  });

  test('groups category, locality, post-office and PIN suggestions and applies them from typo queries', async ({ page }) => {
    await mockMarketplaceApi(page);
    await page.goto('/marketplace', { waitUntil: 'domcontentloaded' });
    const combo = page.getByPlaceholder(/Search cars, buses/i);
    const listbox = page.getByRole('listbox', { name: 'Search suggestions' });
    await combo.waitFor();

    // Category typo -> Truck / lorry.
    await combo.fill('truk');
    const truck = listbox.getByRole('option', { name: 'Truck / lorry', exact: true });
    await expect(truck).toBeVisible();
    await expect(listbox).toContainText('Categories');
    await expect(listbox).toContainText('Typo match');
    await truck.click();
    await expect(page).toHaveURL(/assetClass=truck/);

    // Post-office typo -> local area + PIN row with post-office hint.
    await combo.fill('gachiboli');
    await expect(listbox).toContainText('Local areas');
    await expect(listbox).toContainText('Pincodes & post offices');
    const locality = listbox.getByRole('option', { name: 'Gachibowli', exact: true });
    await expect(locality).toBeVisible();
    const pin = listbox.getByRole('option', { name: '500032', exact: true });
    await expect(pin).toBeVisible();
    await expect(listbox).toContainText('Post office: Gachibowli');
    await locality.click();
    await expect(page).toHaveURL(/city=Hyderabad/);
    await expect(page).toHaveURL(/area=Gachibowli/);
    await expect(page.getByRole('button', { name: 'Remove Area: Gachibowli' })).toBeVisible();

    // Explicit PIN query selects the pincode filter.
    await combo.fill('560001');
    const pinOption = listbox.getByRole('option', { name: '560001', exact: true });
    await expect(pinOption).toBeVisible();
    await pinOption.click();
    await expect(page).toHaveURL(/pincode=560001/);
    await expect(page.getByRole('button', { name: 'Remove Pincode: 560001' })).toBeVisible();
  });
});
