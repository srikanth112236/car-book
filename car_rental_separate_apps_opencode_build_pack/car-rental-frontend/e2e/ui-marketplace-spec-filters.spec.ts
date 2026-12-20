import { test, expect, type Page } from '@playwright/test';

test.use({ serviceWorkers: 'block' });

async function mockMarketplaceApi(page: Page) {
  const listingsRequests: string[] = [];
  const facetsRequests: string[] = [];
  await page.route('**/api/v1/**', async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    if (path.endsWith('/public/marketplace/listings')) {
      listingsRequests.push(url.toString());
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ rows: [], total: 0 }) });
    }
    if (path.endsWith('/public/marketplace/facets')) {
      facetsRequests.push(url.toString());
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ assetClasses: [], price: { min: 0, max: 10000 }, flags: {}, priceBands: [], total: 0 }),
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
    if (path.endsWith('/asset-specs')) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ assetClasses: [] }) });
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
  });
  return { listingsRequests, facetsRequests };
}

const CLASS_CASES: Array<{
  code: string;
  label: string;
  filterLabel: string;
  expectedDataTestIds: string[];
}> = [
  { code: 'car', label: 'Car', filterLabel: 'Minimum seats', expectedDataTestIds: ['spec-filter-seats', 'spec-filter-fuelType', 'spec-filter-transmission', 'spec-filter-ac'] },
  { code: 'bike', label: 'Bike / scooter', filterLabel: 'Minimum engine', expectedDataTestIds: ['spec-filter-engineCc', 'spec-filter-fuelType', 'spec-filter-transmission', 'spec-filter-helmetIncluded'] },
  { code: 'threeWheeler', label: 'Auto / 3W', filterLabel: 'Minimum seats', expectedDataTestIds: ['spec-filter-seats', 'spec-filter-fuelType', 'spec-filter-bodyType'] },
  { code: 'tempo', label: 'Tempo', filterLabel: 'Minimum seats', expectedDataTestIds: ['spec-filter-seats', 'spec-filter-fuelType', 'spec-filter-transmission', 'spec-filter-ac'] },
  { code: 'bus', label: 'Bus / coach', filterLabel: 'Minimum seats', expectedDataTestIds: ['spec-filter-seats', 'spec-filter-fuelType', 'spec-filter-bodyType', 'spec-filter-ac', 'spec-filter-permit'] },
  { code: 'truck', label: 'Truck', filterLabel: 'Minimum payload (tonnage)', expectedDataTestIds: ['spec-filter-tonnage', 'spec-filter-bodyType', 'spec-filter-bodyLengthFt', 'spec-filter-fuelType', 'spec-filter-transmission'] },
  { code: 'trailer', label: 'Trailer', filterLabel: 'Minimum capacity', expectedDataTestIds: ['spec-filter-capacityTons', 'spec-filter-axles', 'spec-filter-trailerType'] },
  { code: 'jcb', label: 'JCB', filterLabel: 'Minimum bucket capacity', expectedDataTestIds: ['spec-filter-bucketCapacity', 'spec-filter-maxLiftHeight', 'spec-filter-shiftHours', 'spec-filter-operatorIncluded', 'spec-filter-attachment'] },
  { code: 'crane', label: 'Crane', filterLabel: 'Minimum boom length', expectedDataTestIds: ['spec-filter-boomLength', 'spec-filter-maxLiftTons', 'spec-filter-craneType', 'spec-filter-operatorIncluded'] },
  { code: 'equipment', label: 'Equipment', filterLabel: 'Equipment / attachment', expectedDataTestIds: ['spec-filter-attachment', 'spec-filter-powerRating', 'spec-filter-operatorIncluded'] },
];

async function selectVehicleClass(page: Page, label: string) {
  const categories = page.getByRole('group', { name: 'Vehicle categories' });
  const pill = categories.getByRole('button', { name: new RegExp(`^${label}(,|\\b)`) });
  if (!(await pill.isVisible().catch(() => false))) {
    await page.getByRole('button', { name: /Show \d+ more types/ }).click();
  }
  await pill.click();
}

test.describe('schema-driven per-asset-class filters (Chunk 1.4)', () => {
  test('each asset class swaps to its own filter fields and hint shows without a class', async ({ page }) => {
    await mockMarketplaceApi(page);
    await page.goto('/marketplace', { waitUntil: 'domcontentloaded' });

    // Open the desktop filter drawer. No class selected yet -> schema hint only.
    await page.getByRole('button', { name: /^Filters/ }).click();
    await expect(page.getByTestId('spec-filter-hint')).toBeVisible();
    await expect(page.getByTestId('spec-filter-panel')).toHaveCount(0);

    for (const scenario of CLASS_CASES) {
      await selectVehicleClass(page, scenario.label);
      const panel = page.getByTestId('spec-filter-panel');
      await expect(panel).toHaveAttribute('data-asset-class', scenario.code);
      await expect(panel.getByRole('heading')).toBeVisible();
      await expect(panel.getByLabel(scenario.filterLabel, { exact: true }).first()).toBeVisible();
      for (const testId of scenario.expectedDataTestIds) {
        await expect(panel.getByTestId(testId)).toBeVisible();
      }
      // No filter controls from another class leak into this panel.
      await expect(panel.locator('[data-spec-filter-field]')).toHaveCount(scenario.expectedDataTestIds.length);
    }
  });

  test('selected filters persist into URL + listing/facets API and active chips clear them', async ({ page }) => {
    const captured = await mockMarketplaceApi(page);
    await page.goto('/marketplace', { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: /^Filters/ }).click();

    // Car: seats=5, fuelType=Petrol, transmission=Automatic, ac=Yes
    await selectVehicleClass(page, 'Car');
    const carPanel = page.getByTestId('spec-filter-panel');
    await carPanel.getByLabel('Minimum seats', { exact: true }).fill('5');
    await carPanel.getByRole('group', { name: 'Fuel type filter' }).getByRole('button', { name: 'Petrol' }).click();
    await carPanel.getByRole('group', { name: 'Transmission filter' }).getByRole('button', { name: 'Automatic' }).click();
    await carPanel.getByRole('group', { name: 'Air conditioned filter' }).getByRole('button', { name: 'Yes' }).click();

    await expect.poll(() => new URL(page.url()).searchParams.get('specs')).toBe('seats:5,fuelType:Petrol,transmission:Automatic,ac:true');
    await expect
      .poll(() => captured.listingsRequests.some((raw) => {
        const u = new URL(raw);
        return u.searchParams.get('assetClass') === 'car' && u.searchParams.get('specs') === 'seats:5,fuelType:Petrol,transmission:Automatic,ac:true';
      }))
      .toBe(true);
    await expect
      .poll(() => captured.facetsRequests.some((raw) => new URL(raw).searchParams.get('specs') === 'seats:5,fuelType:Petrol,transmission:Automatic,ac:true'))
      .toBe(true);

    // Active chips appear for selected spec filters (desktop active strip).
    await expect(page.getByText('Fuel type: Petrol').first()).toBeVisible();
    await expect(page.getByText('Air conditioned: Yes').first()).toBeVisible();

    // Switching class to Truck strips car-only specs (seats/ac); shared fuelType/transmission stay valid.
    await selectVehicleClass(page, 'Truck');
    await expect(page.getByTestId('spec-filter-panel')).toHaveAttribute('data-asset-class', 'truck');
    await expect.poll(() => new URL(page.url()).searchParams.get('specs')).toBe('fuelType:Petrol,transmission:Automatic');
    const truckPanel = page.getByTestId('spec-filter-panel');
    await truckPanel.getByLabel('Minimum payload (tonnage)', { exact: true }).fill('7.5');
    await truckPanel.getByRole('group', { name: 'Body type filter' }).getByRole('button', { name: 'Open' }).click();
    await truckPanel.getByLabel('Minimum body length', { exact: true }).fill('20');
    const truckSpecs = 'tonnage:7.5,bodyType:Open,bodyLengthFt:20,fuelType:Petrol,transmission:Automatic';
    await expect.poll(() => new URL(page.url()).searchParams.get('specs')).toBe(truckSpecs);
    await expect
      .poll(() => captured.listingsRequests.some((raw) => new URL(raw).searchParams.get('assetClass') === 'truck' && new URL(raw).searchParams.get('specs') === truckSpecs))
      .toBe(true);

    // Clear filters resets URL state and panel values.
    await page.getByRole('button', { name: /^Reset filters$/ }).click();
    await expect.poll(() => new URL(page.url()).searchParams.get('specs')).toBeNull();
    await expect.poll(() => new URL(page.url()).searchParams.get('assetClass')).toBeNull();
    await expect(page.getByTestId('spec-filter-hint')).toBeVisible();
  });

  test('JCB/bus/trailer/equipment filters validate input and map to correct URL params', async ({ page }) => {
    await mockMarketplaceApi(page);
    await page.goto('/marketplace', { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: /^Filters/ }).click();

    // JCB: empty entry has no specs; valid lift/shift + operator + attachment
    await selectVehicleClass(page, 'JCB');
    let panel = page.getByTestId('spec-filter-panel');
    await panel.getByLabel('Minimum lift height', { exact: true }).fill('4');
    await panel.getByLabel('Minimum shift hours', { exact: true }).fill('8');
    await panel.getByRole('group', { name: 'Operator included filter' }).getByRole('button', { name: 'Yes' }).click();
    await panel.getByLabel('Attachment', { exact: true }).fill('Breaker');
    await panel.getByLabel('Attachment', { exact: true }).press('Enter');
    await expect.poll(() => new URL(page.url()).searchParams.get('specs')).toBe('maxLiftHeight:4,shiftHours:8,operatorIncluded:true,attachment:Breaker');

    // Invalid numeric input announces an error and never reaches the URL/API
    await panel.getByLabel('Minimum shift hours', { exact: true }).fill('99');
    await expect(panel.getByRole('alert')).toContainText('at most 24');
    expect(new URL(page.url()).searchParams.get('specs')).toBe('maxLiftHeight:4,shiftHours:8,operatorIncluded:true,attachment:Breaker');

    // Bus: permit + ac toggles
    await selectVehicleClass(page, 'Bus / coach');
    panel = page.getByTestId('spec-filter-panel');
    await panel.getByRole('group', { name: 'Commercial permit filter' }).getByRole('button', { name: 'Yes' }).click();
    await panel.getByRole('group', { name: 'Air conditioned filter' }).getByRole('button', { name: 'No' }).click();
    await expect.poll(() => new URL(page.url()).searchParams.get('specs')).toBe('ac:false,permit:true');

    // Trailer: capacity + axles + type
    await selectVehicleClass(page, 'Trailer');
    panel = page.getByTestId('spec-filter-panel');
    await panel.getByLabel('Minimum capacity', { exact: true }).fill('20');
    await panel.getByLabel('Minimum axles', { exact: true }).fill('3');
    await panel.getByRole('group', { name: 'Trailer type filter' }).getByRole('button', { name: 'Flatbed' }).click();
    await expect.poll(() => new URL(page.url()).searchParams.get('specs')).toBe('capacityTons:20,axles:3,trailerType:Flatbed');

    // Equipment: text attachment + power rating
    await selectVehicleClass(page, 'Equipment');
    panel = page.getByTestId('spec-filter-panel');
    await panel.getByLabel('Equipment / attachment', { exact: true }).fill('Generator');
    await panel.getByLabel('Equipment / attachment', { exact: true }).press('Enter');
    await panel.getByLabel('Power rating', { exact: true }).fill('5 kVA');
    await panel.getByLabel('Power rating', { exact: true }).press('Enter');
    await expect.poll(() => new URL(page.url()).searchParams.get('specs')).toBe('attachment:Generator,powerRating:5%20kVA');
  });
});
