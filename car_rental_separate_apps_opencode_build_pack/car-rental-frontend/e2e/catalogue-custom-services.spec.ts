import { test, expect, type APIRequestContext, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { apiDelete, apiGet, apiPatch, apiPost, loginAs, randomPhone } from './helpers';

test.describe.configure({ timeout: 300_000 });

const SHOT_DIR = path.resolve(process.cwd(), 'test-results', 'catalogue-custom-services');

function listOf(body: any): any[] {
  return Array.isArray(body) ? body : body?.data ?? [];
}

async function deleteTenantAndVerify(
  request: APIRequestContext,
  platformToken: string,
  tenantId: string,
  companyId: string,
) {
  const report: any = { tenantId, companyId, deleted: false, removedFromList: false, checkedAt: null };
  if (!tenantId) return report;
  const del = await apiDelete(request, platformToken, `/superadmin/tenants/${tenantId}`).catch(() => ({ status: 0 }));
  report.deleteStatus = (del as any).status;
  report.deleted = (del as any).status === 200;
  await new Promise((resolve) => setTimeout(resolve, 300));
  const listRes = await apiGet(request, platformToken, '/superadmin/tenants').catch(() => ({ body: [] }));
  const rows = listOf(listRes.body);
  report.removedFromList = !rows.some(
    (row: any) => String(row._id) === tenantId || String(row.companyId) === companyId,
  );
  report.checkedAt = new Date().toISOString();
  return report;
}

async function openSelect(page: Page, selector: string): Promise<string[]> {
  await page.locator(selector).click();
  const list = page.locator('ul[role="listbox"]');
  await expect(list).toBeVisible({ timeout: 10_000 });
  return (await list.locator('button').allInnerTexts()).map((text) => text.replace(/✓/g, '').trim());
}

async function chooseOpenOption(page: Page, label: string | RegExp) {
  const option = page.locator('ul[role="listbox"] button').filter({ hasText: label }).first();
  await expect(option).toBeVisible({ timeout: 10_000 });
  await option.click();
  await expect(page.locator('ul[role="listbox"]')).toHaveCount(0);
}

async function pickSelect(page: Page, selector: string, label: string | RegExp) {
  await openSelect(page, selector);
  await chooseOpenOption(page, label);
}

test.describe('Phase 8 (P5) — Tenant-defined services, trip types and packages', () => {
  test('admin defines a custom trip type and service, edits the vehicle matrix, builds a custom package and targets a rate rule — end to end', async ({
    page,
    request,
  }) => {
    fs.mkdirSync(SHOT_DIR, { recursive: true });
    page.setDefaultTimeout(20_000);
    const shot = async (name: string) => {
      await page.screenshot({ path: path.join(SHOT_DIR, name), fullPage: true }).catch(() => undefined);
    };

    const platform = await loginAs(request, 'platform');
    const suffix = `${Date.now()}`.slice(-7);
    const businessName = `P8 Custom Services Rentals ${suffix}`;
    const adminEmail = `e2e.p8custom.${suffix}@example.com`;
    const adminPassword = 'VedaOwner#2026!';
    let tenantId = '';
    let companyId = '';
    let cleanupReport: any = null;
    let branchId = '';
    let vehicleId = '';
    let customerId = '';
    let ownerToken = '';
    let customCode = '';
    let customTripCode = '';

    try {
      // ---------- Temporary workspace ----------
      const created = await apiPost(request, platform.token, '/superadmin/tenants', {
        name: businessName,
        adminEmail,
        adminName: 'P8 Catalogue Owner',
        adminPhone: '9876543210',
        adminPassword,
        planCode: 'starter_single',
      });
      expect(created.status, JSON.stringify(created.body).slice(0, 600)).toBe(201);
      const tenant = created.body?.tenant || {};
      tenantId = String(tenant._id || '');
      companyId = String(tenant.companyId || created.body?.adminUser?.companyId || '');
      expect(tenantId && companyId).toBeTruthy();
      expect(
        (
          await apiPatch(request, platform.token, `/superadmin/tenants/${tenantId}/activate-subscription`, {
            days: 7,
          })
        ).status,
      ).toBe(200);

      const ownerLogin = await apiPost(request, undefined, '/auth/login', {
        email: adminEmail,
        password: adminPassword,
      });
      expect(ownerLogin.status, JSON.stringify(ownerLogin.body).slice(0, 300)).toBe(200);
      ownerToken = String(ownerLogin.body?.accessToken || '');
      expect(ownerToken).toBeTruthy();
      await apiPost(request, ownerToken, '/onboarding/splash-seen', {});

      const future = new Date(Date.now() + 2 * 365 * 86400000).toISOString();
      const complete = await apiPost(request, ownerToken, '/onboarding/complete', {
        business: { companyName: businessName, city: 'Hyderabad', state: 'Telangana' },
        branch: { name: 'Custom Hub', code: 'CUS-01', city: 'Hyderabad' },
        enabledAssetClasses: ['car'],
        rentalModels: ['selfDrive'],
        offerings: [
          {
            rentalModel: 'selfDrive',
            enabled: true,
            assetClasses: ['car'],
            tripTypes: ['daily'],
            defaults: { rateUnit: 'day', minUnits: 1, includedKm: 100, deposit: 2000, driverIncluded: false },
          },
        ],
        vehicles: [
          {
            registrationNumber: 'TS09P8CAR1',
            assetClass: 'car',
            model: 'Amaze',
            make: 'Honda',
            fuelType: 'Petrol',
            seats: 5,
            pricePerDay: 2400,
            compliance: {
              rc: { number: 'RC-P8-1', validTo: future },
              insurance: { number: 'INS-P8-1', validTo: future },
              puc: { number: 'PUC-P8-1', validTo: future },
            },
          },
        ],
      });
      expect(complete.status, JSON.stringify(complete.body).slice(0, 600)).toBeLessThan(300);

      branchId = String(listOf((await apiGet(request, ownerToken, '/branches')).body)[0]?._id || '');
      const vehicle = listOf((await apiGet(request, ownerToken, '/vehicles?limit=50')).body)[0];
      vehicleId = String(vehicle?._id || '');
      expect(branchId && vehicleId).toBeTruthy();

      const customerRes = await apiPost(request, ownerToken, '/customers', {
        name: 'Custom Service Customer',
        phone: randomPhone(),
      });
      expect(customerRes.status, JSON.stringify(customerRes.body).slice(0, 300)).toBeLessThan(300);
      customerId = String(customerRes.body?._id || '');
      expect(customerId).toBeTruthy();

      // ---------- Owner signs in to the admin UI ----------
      await page.goto('/login');
      await page.locator('#email').fill(adminEmail);
      await page.locator('#password').fill(adminPassword);
      await page.getByRole('button', { name: /sign in/i }).click();
      await page.waitForURL(/\/admin\/dashboard/, { timeout: 30_000 });

      // =====================================================================
      // 8.1 Custom trip types + custom service + asset-class matrix editor
      // =====================================================================
      await page.goto('/admin/settings/services');
      await expect(page.getByRole('heading', { name: 'Services & pricing' })).toBeVisible({ timeout: 20_000 });
      await expect(page.getByText('1 of 10 services enabled')).toBeVisible();

      // Add a custom trip type, then rename it (proves it stays editable later).
      const tripCard = page.getByTestId('custom-trip-types');
      await expect(tripCard).toBeVisible();
      await tripCard.locator('#new-trip-type-label').fill('Drone Show');
      const addTripWait = page.waitForResponse(
        (r) => r.url().endsWith('/api/v1/service-offerings/trip-types') && r.request().method() === 'POST',
        { timeout: 20_000 },
      );
      await tripCard.getByTestId('add-trip-type-btn').click();
      expect((await addTripWait).status()).toBeLessThan(300);

      const customTripRow = tripCard.getByTestId('custom-trip-type-custom_drone-show');
      await expect(customTripRow).toBeVisible({ timeout: 15_000 });
      await expect(customTripRow).toContainText('Drone Show');
      await expect(customTripRow).toContainText('Used by 0 services');

      await customTripRow.getByRole('button', { name: 'Edit', exact: true }).click();
      await customTripRow.getByLabel('Trip type name Drone Show').fill('Drone Showcase');
      const renameWait = page.waitForResponse(
        (r) =>
          r.url().endsWith('/api/v1/service-offerings/trip-types/custom_drone-show') &&
          r.request().method() === 'PATCH',
        { timeout: 20_000 },
      );
      await customTripRow.getByRole('button', { name: 'Save name' }).click();
      expect((await renameWait).status()).toBeLessThan(300);
      await expect(customTripRow).toContainText('Drone Showcase');

      // Add the custom service using the new custom trip type.
      const addService = page.getByTestId('add-custom-service');
      await addService.locator('#custom-service-label').fill('Drone Light Shows');
      await addService.locator('#custom-service-hint').fill('Night drone formations');
      await pickSelect(page, '[data-testid="add-custom-service"] #custom-service-mode', /^Event$/);
      await expect(addService.getByRole('button', { name: 'Cars & SUVs', exact: true })).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      await addService.getByRole('button', { name: 'Drone Showcase', exact: true }).click();
      const createServiceWait = page.waitForResponse(
        (r) => r.url().endsWith('/api/v1/service-offerings/custom') && r.request().method() === 'POST',
        { timeout: 20_000 },
      );
      await addService.getByTestId('add-custom-service-btn').click();
      const createServiceRes = await createServiceWait;
      expect(createServiceRes.status(), JSON.stringify(await createServiceRes.text()).slice(0, 500)).toBeLessThan(300);

      let catalogue = await apiGet(request, ownerToken, '/service-offerings');
      expect(catalogue.status).toBe(200);
      const customOffering = catalogue.body.offerings.find((entry: any) => entry.label === 'Drone Light Shows');
      expect(customOffering, JSON.stringify(catalogue.body.offerings.map((o: any) => o.label))).toBeTruthy();
      customCode = String(customOffering.rentalModel);
      customTripCode = 'custom_drone-show';
      expect(customCode).toMatch(/^custom_drone-light-shows/);
      expect(customOffering).toEqual(
        expect.objectContaining({
          custom: true,
          enabled: true,
          mode: 'event',
          hint: 'Night drone formations',
          assetClasses: ['car'],
          tripTypes: [customTripCode],
        }),
      );
      expect(customOffering.tripTypeDetails).toEqual([
        expect.objectContaining({ code: customTripCode, label: 'Drone Showcase', custom: true }),
      ]);
      const customTripDef = catalogue.body.tripTypes.find((def: any) => def.code === customTripCode);
      expect(customTripDef).toEqual(
        expect.objectContaining({ label: 'Drone Showcase', shortLabel: 'Drone Showcase', custom: true }),
      );

      const customCard = page.getByTestId(`offering-${customCode}`);
      await expect(customCard).toBeVisible({ timeout: 15_000 });
      await expect(customCard).toContainText('Drone Light Shows');
      await expect(customCard).toContainText('Custom');
      await expect(page.getByText('2 of 11 services enabled')).toBeVisible();
      await expect(tripCard.getByTestId(`custom-trip-type-${customTripCode}`)).toContainText('Used by 1 service');

      // Asset-class matrix + custom service metadata edited in the draft, then saved.
      const matrix = page.getByTestId('asset-class-matrix');
      const tempoCell = matrix.getByTestId(`matrix-cell-${customCode}-tempo`);
      await expect(tempoCell).not.toBeChecked();
      await tempoCell.check();
      await expect(tempoCell).toBeChecked();
      await customCard.locator(`#custom-hint-${customCode}`).fill('Night drone formations with music');
      await shot('01-custom-service-and-matrix.png');

      const saveWait = page.waitForResponse(
        (r) => r.url().endsWith('/api/v1/service-offerings') && r.request().method() === 'PUT',
        { timeout: 20_000 },
      );
      await page.getByRole('button', { name: 'Save changes' }).first().click();
      const saveRes = await saveWait;
      expect(saveRes.status(), JSON.stringify(await saveRes.text()).slice(0, 500)).toBeLessThan(300);
      await expect(page.getByText('Services & pricing saved')).toBeVisible({ timeout: 10_000 });

      catalogue = await apiGet(request, ownerToken, '/service-offerings');
      const savedOffering = catalogue.body.offerings.find((entry: any) => entry.rentalModel === customCode);
      expect(savedOffering.assetClasses.sort()).toEqual(['car', 'tempo']);
      expect(savedOffering.hint).toBe('Night drone formations with music');

      // Reload confirms the matrix + metadata persisted.
      await page.reload();
      await expect(page.getByRole('heading', { name: 'Services & pricing' })).toBeVisible({ timeout: 20_000 });
      await expect(page.getByTestId(`matrix-cell-${customCode}-tempo`)).toBeChecked();
      await expect(page.locator(`#custom-hint-${customCode}`)).toHaveValue('Night drone formations with music');

      // Guards: removing a trip type or custom service in use is rejected with actionable errors.
      const usedTripBlock = await apiDelete(request, ownerToken, `/service-offerings/trip-types/${customTripCode}`);
      expect(usedTripBlock.status).toBe(400);
      expect(String(usedTripBlock.body?.message || '')).toMatch(/used by 1 service/i);
      const invalidTrip = await apiPatch(request, ownerToken, `/service-offerings/${customCode}`, {
        tripTypes: ['moon-tour'],
      });
      expect(invalidTrip.status).toBe(400);
      expect(String(invalidTrip.body?.message || '')).toMatch(/Unknown trip type/);

      // =====================================================================
      // 8.2 Package built on the custom service + trip type entirely in UI
      // =====================================================================
      await page.goto('/admin/packages');
      await expect(page.getByRole('heading', { name: 'Packages & plans' })).toBeVisible({ timeout: 20_000 });
      await page.getByRole('button', { name: 'New plan' }).click();
      const newDrawer = page.getByRole('dialog', { name: 'New plan' });
      await expect(newDrawer).toBeVisible();
      await newDrawer.locator('#pk-name').fill('Drone Light Show Plan');
      await pickSelect(page, '[role="dialog"] #pk-model', /^Drone Light Shows$/);
      await expect(newDrawer.locator('#pk-class')).toContainText('Car');
      const customTripOptions = await openSelect(page, '[role="dialog"] #pk-trip');
      expect(customTripOptions).toEqual(['All trip types (default)', 'Drone Showcase']);
      await chooseOpenOption(page, /^Drone Showcase$/);
      await expect(newDrawer.locator('#pk-trip')).toContainText('Drone Showcase');
      await expect(newDrawer.getByTestId('pkg-catalogue-warnings')).toHaveCount(0);
      await newDrawer.locator('#pk-base').fill('24999');
      await newDrawer.locator('#pk-hours').fill('3');
      await newDrawer.locator('#pk-km').fill('30');
      await newDrawer.locator('#pk-xkm').fill('40');
      await newDrawer.locator('#pk-xhr').fill('900');
      const createPkgWait = page.waitForResponse(
        (r) => r.url().endsWith('/api/v1/packages') && r.request().method() === 'POST',
        { timeout: 20_000 },
      );
      await newDrawer.getByRole('button', { name: 'Create plan' }).click();
      const createPkgRes = await createPkgWait;
      expect(createPkgRes.status(), JSON.stringify(await createPkgRes.text()).slice(0, 500)).toBeLessThan(300);
      await expect(newDrawer).toBeHidden({ timeout: 15_000 });

      const customPkgCard = page.locator('main section.card').filter({ hasText: 'Drone Light Show Plan' });
      await expect(customPkgCard).toBeVisible({ timeout: 15_000 });
      await expect(customPkgCard.getByTestId('pkg-model-badge')).toHaveText('Drone Light Shows');
      await expect(customPkgCard.getByTestId('pkg-asset-badge')).toHaveText('Car');
      await expect(customPkgCard.getByTestId('pkg-trip-badge')).toHaveText('Drone Showcase');
      await expect(customPkgCard.getByTestId('pkg-not-bookable-badge')).toHaveCount(0);
      await shot('02-custom-package-badges.png');

      const packagesAfter = listOf((await apiGet(request, ownerToken, '/packages/all')).body);
      const savedPackage = packagesAfter.find((p: any) => p.name === 'Drone Light Show Plan');
      expect(savedPackage, JSON.stringify(packagesAfter).slice(0, 400)).toBeTruthy();
      expect(savedPackage.rentalModel).toBe(customCode);
      expect(savedPackage.assetClass).toBe('car');
      expect(savedPackage.tripType).toBe('Drone Showcase');
      expect(Number(savedPackage.basePrice)).toBe(24999);

      // Deleting a custom service that has packages is blocked.
      const usedServiceBlock = await apiDelete(request, ownerToken, `/service-offerings/custom/${customCode}`);
      expect(usedServiceBlock.status).toBe(400);
      expect(String(usedServiceBlock.body?.message || '')).toMatch(/used by 1 package/i);

      // Booking + quote APIs accept the custom combination and resolve it to canonical codes.
      const scheduledAt = new Date(Math.ceil((Date.now() + 3 * 86400000) / 60000) * 60000).toISOString();
      const bookingRes = await apiPost(request, ownerToken, '/bookings', {
        branchId,
        customerId,
        vehicleId,
        packageId: String(savedPackage._id),
        bookingType: 'one-way',
        assetClass: 'car',
        rentalModel: customCode,
        tripType: 'Drone Showcase',
        trip: { pickup: 'Hitec City', drop: 'Gachibowli' },
        scheduledAt,
        estimatedHours: 3,
        withDriver: true,
      });
      expect(bookingRes.status, JSON.stringify(bookingRes.body).slice(0, 500)).toBeLessThan(300);
      expect(bookingRes.body?.rentalModel).toBe(customCode);
      expect(bookingRes.body?.tripType).toBe(customTripCode);
      const bookingNumber = String(bookingRes.body?.bookingNumber || '');
      expect(bookingNumber).toMatch(/^BK-/);

      // =====================================================================
      // 8.3 Rate rule targeting the custom service + trip type, with preview
      // =====================================================================
      await page.goto('/admin/rate-cards');
      await expect(page.locator('main')).toContainText('Rate cards', { timeout: 20_000 });
      await page.getByRole('button', { name: 'New rate card' }).click();
      const rcModal = page.getByRole('dialog', { name: 'New rate card' });
      await expect(rcModal).toBeVisible();
      await rcModal.locator('#rc-name').fill('Drone Showcase Premium');
      await rcModal.locator('#rc-rule-0-base').fill('24999');
      await rcModal.locator('#rc-rule-0-min').fill('1');

      const rcModelOptions = await openSelect(page, '[role="dialog"] #rc-rule-0-model');
      expect(rcModelOptions).toEqual(expect.arrayContaining(['Any rental model', 'Drone Light Shows']));
      await chooseOpenOption(page, /^Drone Light Shows$/);
      const rcTripOptions = await openSelect(page, '[role="dialog"] #rc-rule-0-trip');
      expect(rcTripOptions).toEqual(['Any trip type', 'Drone Showcase']);
      await chooseOpenOption(page, /^Drone Showcase$/);
      await expect(rcModal.getByTestId('rate-rule-summary-0')).toContainText(
        'Applies to Drone Light Shows · Drone Showcase — ₹24,999 per day · min 1',
      );

      const previewWait = page.waitForResponse(
        (r) => r.url().endsWith('/api/v1/rate-cards/preview') && r.request().method() === 'POST',
        { timeout: 20_000 },
      );
      await rcModal.getByTestId('rate-preview-btn').click();
      expect((await previewWait).status()).toBeLessThan(300);
      const previewBox = rcModal.getByTestId('rate-rule-preview');
      await expect(previewBox).toBeVisible();
      await expect(previewBox).toContainText('1 package(s) · 1 booking(s) match');
      const previewPkg = previewBox.getByTestId('rate-preview-package');
      await expect(previewPkg).toHaveCount(1);
      await expect(previewPkg).toContainText('Drone Light Show Plan');
      await expect(previewPkg).toContainText('Rule 1 · Drone Light Shows · Drone Showcase');
      const previewBooking = previewBox.getByTestId('rate-preview-booking');
      await expect(previewBooking).toHaveCount(1);
      await expect(previewBooking).toContainText(bookingNumber);
      await expect(previewBooking).toContainText('Rule 1 · Drone Light Shows · Drone Showcase');
      await shot('03-rate-card-custom-preview.png');

      const rcSaveWait = page.waitForResponse(
        (r) => r.url().endsWith('/api/v1/rate-cards') && r.request().method() === 'POST',
        { timeout: 20_000 },
      );
      await rcModal.getByRole('button', { name: 'Save rate card' }).click();
      const rcSaveRes = await rcSaveWait;
      expect(rcSaveRes.status(), JSON.stringify(await rcSaveRes.text()).slice(0, 500)).toBeLessThan(300);
      await expect(rcModal).toBeHidden({ timeout: 15_000 });

      const savedCardRow = page.locator('main section.card').filter({ hasText: 'Drone Showcase Premium' });
      await expect(savedCardRow).toBeVisible({ timeout: 15_000 });
      await expect(savedCardRow.getByTestId('rate-rule-scope')).toHaveText('Drone Light Shows · Drone Showcase');
      await shot('04-rate-cards-saved-custom.png');

      const cards = listOf((await apiGet(request, ownerToken, '/rate-cards')).body);
      const savedCard = cards.find((card: any) => card.name === 'Drone Showcase Premium');
      expect(savedCard?._id, JSON.stringify(cards).slice(0, 400)).toBeTruthy();
      expect(savedCard.rules[0]).toEqual(
        expect.objectContaining({
          unit: 'day',
          baseRate: 24999,
          minUnits: 1,
          rentalModel: customCode,
          tripType: customTripCode,
        }),
      );

      // Real quote on the custom service/trip prices from the targeted rule.
      const quoteRes = await apiPost(request, ownerToken, '/quotes', {
        branchId,
        customerId,
        vehicleCategory: 'Sedan',
        assetClass: 'car',
        rentalModel: customCode,
        tripType: 'Drone Showcase',
        rateCardId: String(savedCard._id),
        rateUnit: 'day',
        units: 1,
        bookingType: 'one-way',
        trip: { pickup: 'Hitec City', drop: 'Gachibowli' },
      });
      expect(quoteRes.status, JSON.stringify(quoteRes.body).slice(0, 500)).toBeLessThan(300);
      expect(quoteRes.body?.rentalModel).toBe(customCode);
      expect(quoteRes.body?.tripType).toBe(customTripCode);
      expect(quoteRes.body?.usageTerms?.unit).toBe('day');
      expect(Number(quoteRes.body?.subtotal)).toBeCloseTo(24999, 2);
    } finally {
      if (tenantId) {
        cleanupReport = await deleteTenantAndVerify(request, platform.token, tenantId, companyId);
        try {
          fs.mkdirSync(SHOT_DIR, { recursive: true });
          fs.writeFileSync(path.join(SHOT_DIR, 'cleanup.json'), JSON.stringify(cleanupReport, null, 2));
        } catch {
          /* evidence best-effort */
        }
      }
    }

    expect(cleanupReport, 'cleanup ran').toBeTruthy();
    expect(cleanupReport.deleted, 'temp tenant deleted').toBe(true);
    expect(cleanupReport.removedFromList, 'temp tenant gone from platform list').toBe(true);
  });
});
