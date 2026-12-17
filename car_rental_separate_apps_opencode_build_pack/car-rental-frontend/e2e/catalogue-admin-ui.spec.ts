import { test, expect, type APIRequestContext, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { apiDelete, apiGet, apiPatch, apiPost, loginAs, randomPhone } from './helpers';

test.describe.configure({ timeout: 300_000 });

const SHOT_DIR = path.resolve(process.cwd(), 'test-results', 'catalogue-admin-ui');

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

test.describe('Phase 7 — Catalogue admin UI completion', () => {
  test('admin builds a non-default rental-model package and a model/trip-targeted rate rule entirely in the UI, with legacy prefill warnings, catalogue validation, not-bookable badges and dry-run preview', async ({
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
    const businessName = `P7 Catalogue Admin Rentals ${suffix}`;
    const adminEmail = `e2e.p7catalogue.${suffix}@example.com`;
    const adminPassword = 'VedaOwner#2026!';
    let tenantId = '';
    let companyId = '';
    let cleanupReport: any = null;

    try {
      // ---------- Temporary workspace with a non-default rental model enabled ----------
      const created = await apiPost(request, platform.token, '/superadmin/tenants', {
        name: businessName,
        adminEmail,
        adminName: 'P7 Catalogue Owner',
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
        (await apiPatch(request, platform.token, `/superadmin/tenants/${tenantId}/activate-subscription`, { days: 7 })).status,
      ).toBe(200);

      const ownerLogin = await apiPost(request, undefined, '/auth/login', { email: adminEmail, password: adminPassword });
      expect(ownerLogin.status, JSON.stringify(ownerLogin.body).slice(0, 300)).toBe(200);
      const owner = String(ownerLogin.body?.accessToken || '');
      expect(owner).toBeTruthy();
      await apiPost(request, owner, '/onboarding/splash-seen', {});

      const future = new Date(Date.now() + 2 * 365 * 86400000).toISOString();
      const complete = await apiPost(request, owner, '/onboarding/complete', {
        business: { companyName: businessName, city: 'Hyderabad', state: 'Telangana' },
        branch: { name: 'Catalogue Hub', code: 'CAT-01', city: 'Hyderabad' },
        enabledAssetClasses: ['car'],
        rentalModels: ['selfDrive', 'wedding', 'airportTransfer'],
        offerings: [
          {
            rentalModel: 'selfDrive', enabled: true, assetClasses: ['car'], tripTypes: ['local-hourly', 'daily'],
            defaults: { rateUnit: 'day', minUnits: 1, includedKm: 100, deposit: 2000, driverIncluded: false },
          },
          {
            rentalModel: 'wedding', enabled: true, assetClasses: ['car'], tripTypes: ['event'],
            defaults: { rateUnit: 'day', minUnits: 1, includedKm: 100, deposit: 2000, driverIncluded: true, driverPerDay: 700 },
          },
          {
            rentalModel: 'airportTransfer', enabled: true, assetClasses: ['car'], tripTypes: ['airport-pickup'],
            defaults: { rateUnit: 'trip', minUnits: 1, includedKm: 40, deposit: 0, driverIncluded: true },
          },
        ],
        vehicles: [
          {
            registrationNumber: 'TS09P7CAR1', assetClass: 'car', model: 'Amaze', make: 'Honda',
            fuelType: 'Petrol', seats: 5, pricePerDay: 2400,
            compliance: {
              rc: { number: 'RC-P7-1', validTo: future },
              insurance: { number: 'INS-P7-1', validTo: future },
              puc: { number: 'PUC-P7-1', validTo: future },
            },
          },
        ],
      });
      expect(complete.status, JSON.stringify(complete.body).slice(0, 500)).toBeLessThan(300);

      const branchId = String(listOf((await apiGet(request, owner, '/branches')).body)[0]?._id || '');
      const vehicle = listOf((await apiGet(request, owner, '/vehicles?limit=50')).body)[0];
      expect(branchId && vehicle?._id).toBeTruthy();

      const customerRes = await apiPost(request, owner, '/customers', {
        name: 'Catalogue Customer',
        phone: randomPhone(),
      });
      expect(customerRes.status, JSON.stringify(customerRes.body).slice(0, 300)).toBeLessThan(300);
      const customerId = String(customerRes.body?._id || '');
      expect(customerId).toBeTruthy();

      // A legacy package row: no rental model, no asset class saved (only its category + prices).
      const legacyRes = await apiPost(request, owner, '/packages', {
        name: 'Legacy All Trips',
        vehicleCategory: 'Sedan',
        hours: 4,
        km: 40,
        basePrice: 1499,
        extraKmRate: 12,
        extraHourRate: 150,
        driverAllowance: 0,
        driverPerDay: 0,
      });
      expect(legacyRes.status, JSON.stringify(legacyRes.body).slice(0, 400)).toBeLessThan(300);
      expect(legacyRes.body?.rentalModel).toBeUndefined();
      // Legacy rows relied on the schema default vehicle type (car) and had no rental model saved.
      expect(legacyRes.body?.assetClass).toBe('car');

      // A real wedding booking so the rate-rule preview can list matched bookings.
      const scheduledAt = new Date(Math.ceil((Date.now() + 3 * 86400000) / 60000) * 60000).toISOString();
      const bookingRes = await apiPost(request, owner, '/bookings', {
        branchId,
        customerId,
        vehicleId: String(vehicle._id),
        bookingType: 'one-way',
        assetClass: 'car',
        rentalModel: 'wedding',
        tripType: 'event',
        trip: { pickup: 'Hitech City', drop: 'Gachibowli' },
        scheduledAt,
        estimatedHours: 6,
        withDriver: true,
      });
      expect(bookingRes.status, JSON.stringify(bookingRes.body).slice(0, 500)).toBeLessThan(300);
      const bookingNumber = String(bookingRes.body?.bookingNumber || '');
      expect(bookingNumber).toMatch(/^BK-/);

      // ---------- Owner signs in to the admin UI ----------
      await page.goto('/login');
      await page.locator('#email').fill(adminEmail);
      await page.locator('#password').fill(adminPassword);
      await page.getByRole('button', { name: /sign in/i }).click();
      await page.waitForURL(/\/admin\/dashboard/, { timeout: 30_000 });

      // =====================================================================
      // 7.1 Packages — explicit rental model / vehicle type / trip type selectors
      // =====================================================================
      await page.goto('/admin/packages');
      await expect(page.getByRole('heading', { name: 'Packages & plans' })).toBeVisible({ timeout: 20_000 });
      const pkgCard = (name: string) => page.locator('main section.card').filter({ hasText: name });

      // Legacy package card before any edit: no model badge yet, category fallback for class.
      const legacyCard = pkgCard('Legacy All Trips');
      await expect(legacyCard).toBeVisible();
      await expect(legacyCard.getByTestId('pkg-model-badge')).toHaveText('No rental model');
      await expect(legacyCard.getByTestId('pkg-asset-badge')).toHaveText('Car');
      await expect(legacyCard.getByTestId('pkg-trip-badge')).toHaveText('All trip types');
      await expect(legacyCard.getByTestId('pkg-not-bookable-badge')).toHaveCount(0);

      // ---- New plan on a non-default model (Wedding & events), entirely via the UI ----
      await page.getByRole('button', { name: 'New plan' }).click();
      const newDrawer = page.getByRole('dialog', { name: 'New plan' });
      await expect(newDrawer).toBeVisible();

      // Selectors are populated from the tenant catalogue and default to the first enabled service.
      await expect(newDrawer.locator('#pk-model')).toContainText('Self-drive rentals');
      await expect(newDrawer.locator('#pk-class')).toContainText('Car');
      await expect(newDrawer.locator('#pk-trip')).toContainText('All trip types (default)');

      await newDrawer.locator('#pk-name').fill('Wedding Special Sedan');
      const modelOptions = await openSelect(page, '[role="dialog"] #pk-model');
      expect(modelOptions).toEqual(
        expect.arrayContaining(['Self-drive rentals', 'Wedding & events', 'Airport transfers']),
      );
      await chooseOpenOption(page, /^Wedding & events$/);
      await expect(newDrawer.locator('#pk-model')).toContainText('Wedding & events');
      await expect(newDrawer.locator('#pk-class')).toContainText('Car');

      // Trip type options are narrowed to the selected service.
      const weddingTripOptions = await openSelect(page, '[role="dialog"] #pk-trip');
      expect(weddingTripOptions).toEqual(['All trip types (default)', 'Wedding & Events']);
      await chooseOpenOption(page, /^Wedding & Events$/);
      await expect(newDrawer.locator('#pk-trip')).toContainText('Wedding & Events');

      await newDrawer.locator('#pk-base').fill('5999');
      await newDrawer.locator('#pk-hours').fill('6');
      await newDrawer.locator('#pk-km').fill('60');
      await newDrawer.locator('#pk-xkm').fill('25');
      await newDrawer.locator('#pk-xhr').fill('350');
      await newDrawer.locator('#pk-driver-day').fill('700');
      await expect(newDrawer.getByTestId('pkg-catalogue-warnings')).toHaveCount(0);

      const createWait = page.waitForResponse(
        (r) => r.url().endsWith('/api/v1/packages') && r.request().method() === 'POST',
        { timeout: 20_000 },
      );
      await newDrawer.getByRole('button', { name: 'Create plan' }).click();
      expect((await createWait).status()).toBe(201);
      await expect(newDrawer).toBeHidden({ timeout: 15_000 });

      const weddingCard = pkgCard('Wedding Special Sedan');
      await expect(weddingCard).toBeVisible({ timeout: 15_000 });
      await expect(weddingCard.getByTestId('pkg-model-badge')).toHaveText('Wedding & events');
      await expect(weddingCard.getByTestId('pkg-asset-badge')).toHaveText('Car');
      await expect(weddingCard.getByTestId('pkg-trip-badge')).toHaveText('Wedding & Events');
      await expect(weddingCard.getByTestId('pkg-not-bookable-badge')).toHaveCount(0);
      await shot('01-packages-targeting-badges.png');

      const afterCreate = listOf((await apiGet(request, owner, '/packages/all')).body);
      const savedWedding = afterCreate.find((p: any) => p.name === 'Wedding Special Sedan');
      expect(savedWedding?.rentalModel, JSON.stringify(savedWedding).slice(0, 400)).toBe('wedding');
      expect(savedWedding?.assetClass).toBe('car');
      expect(savedWedding?.tripType).toBe('Wedding & Events');
      expect(Number(savedWedding?.basePrice)).toBe(5999);

      // Switching model narrows trip options, resets an invalid trip type and keeps a valid vehicle type.
      await page.getByRole('button', { name: 'New plan' }).click();
      const switchDrawer = page.getByRole('dialog', { name: 'New plan' });
      await pickSelect(page, '[role="dialog"] #pk-model', /^Airport transfers$/);
      const airportTripOptions = await openSelect(page, '[role="dialog"] #pk-trip');
      expect(airportTripOptions).toEqual(['All trip types (default)', 'Airport Pickup']);
      await chooseOpenOption(page, /^Airport Pickup$/);
      await expect(switchDrawer.locator('#pk-trip')).toContainText('Airport Pickup');
      await pickSelect(page, '[role="dialog"] #pk-model', /^Self-drive rentals$/);
      await expect(switchDrawer.locator('#pk-trip')).toContainText('All trip types (default)');
      await expect(switchDrawer.locator('#pk-class')).toContainText('Car');
      await switchDrawer.getByRole('button', { name: 'Close panel' }).click();
      await expect(switchDrawer).toBeHidden();

      // ---- Editing the legacy package shows the legacy prefill warning and saves explicit fields ----
      await legacyCard.getByRole('button', { name: 'Edit plan' }).click();
      const legacyDrawer = page.getByRole('dialog', { name: 'Edit Legacy All Trips' });
      await expect(legacyDrawer).toBeVisible();
      const legacyWarning = legacyDrawer.getByTestId('pkg-catalogue-warnings');
      await expect(legacyWarning).toBeVisible();
      await expect(legacyWarning).toContainText('Legacy prefill — review');
      await expect(legacyWarning).toContainText(/no rental model saved\. We prefilled “Self-drive rentals”/i);
      await expect(legacyWarning).not.toContainText(/no vehicle type saved/i);
      await expect(legacyDrawer.locator('#pk-model')).toContainText('Self-drive rentals');
      await expect(legacyDrawer.locator('#pk-class')).toContainText('Car');
      await shot('02-package-legacy-prefill-warning.png');

      const legacyUpdateWait = page.waitForResponse(
        (r) => r.url().includes('/api/v1/packages/') && r.request().method() === 'PATCH',
        { timeout: 20_000 },
      );
      await legacyDrawer.getByRole('button', { name: 'Save plan' }).click();
      expect((await legacyUpdateWait).status()).toBeLessThan(300);
      await expect(legacyDrawer).toBeHidden({ timeout: 15_000 });

      const afterLegacy = listOf((await apiGet(request, owner, '/packages/all')).body);
      const savedLegacy = afterLegacy.find((p: any) => p.name === 'Legacy All Trips');
      expect(savedLegacy?.rentalModel, JSON.stringify(savedLegacy).slice(0, 400)).toBe('selfDrive');
      expect(savedLegacy?.assetClass).toBe('car');
      await expect(pkgCard('Legacy All Trips').getByTestId('pkg-model-badge')).toHaveText('Self-drive rentals');

      // ---- Disabled service: package becomes "Not bookable"; saving the form is blocked with the reason ----
      const disable = await apiPatch(request, owner, '/service-offerings/wedding', { enabled: false });
      expect(disable.status, JSON.stringify(disable.body).slice(0, 300)).toBeLessThan(300);
      await page.reload();
      await expect(page.getByRole('heading', { name: 'Packages & plans' })).toBeVisible({ timeout: 20_000 });
      const disabledWeddingCard = pkgCard('Wedding Special Sedan');
      await expect(disabledWeddingCard.getByTestId('pkg-not-bookable-badge')).toBeVisible({ timeout: 15_000 });
      await expect(disabledWeddingCard.getByTestId('pkg-not-bookable-badge')).toHaveText('Not bookable');
      await expect(disabledWeddingCard).toContainText(/Wedding & events is disabled/i);
      await shot('03-packages-not-bookable.png');

      await disabledWeddingCard.getByRole('button', { name: 'Edit plan' }).click();
      const blockedDrawer = page.getByRole('dialog', { name: 'Edit Wedding Special Sedan' });
      await expect(blockedDrawer).toBeVisible();
      await expect(blockedDrawer.getByTestId('pkg-catalogue-warnings')).toContainText(/currently disabled/i);
      await blockedDrawer.getByRole('button', { name: 'Save plan' }).click();
      const formError = blockedDrawer.getByTestId('pkg-catalogue-error');
      await expect(formError).toBeVisible({ timeout: 10_000 });
      await expect(formError).toContainText('Wedding & events is disabled for this workspace');
      await expect(blockedDrawer).toBeVisible();
      await shot('04-package-catalogue-validation-error.png');
      await blockedDrawer.getByRole('button', { name: 'Close panel' }).click();
      await expect(blockedDrawer).toBeHidden();

      const reEnable = await apiPatch(request, owner, '/service-offerings/wedding', { enabled: true });
      expect(reEnable.status).toBeLessThan(300);
      await page.reload();
      await expect(page.getByRole('heading', { name: 'Packages & plans' })).toBeVisible({ timeout: 20_000 });
      await expect(pkgCard('Wedding Special Sedan').getByTestId('pkg-not-bookable-badge')).toHaveCount(0);

      // =====================================================================
      // 7.2 Rate cards — rental model / trip type targeting + dry-run preview
      // =====================================================================
      await page.goto('/admin/rate-cards');
      await expect(page.locator('main')).toContainText('Rate cards', { timeout: 20_000 });
      await page.getByRole('button', { name: 'New rate card' }).click();
      const rcModal = page.getByRole('dialog', { name: 'New rate card' });
      await expect(rcModal).toBeVisible();

      await rcModal.locator('#rc-name').fill('Wedding Premium Rate');
      await expect(rcModal.locator('#rc-asset-class')).toContainText('Car');

      // Rule 1: targeted at Wedding & events / Wedding & Events.
      await rcModal.locator('#rc-rule-0-base').fill('8999');
      await rcModal.locator('#rc-rule-0-min').fill('1');
      await expect(rcModal.getByTestId('rate-rule-summary-0')).toContainText(
        'Applies to All rental models · All trip types — ₹8,999 per day · min 1',
      );
      const rcModelOptions = await openSelect(page, '[role="dialog"] #rc-rule-0-model');
      expect(rcModelOptions).toEqual(expect.arrayContaining(['Any rental model', 'Wedding & events', 'Self-drive rentals']));
      await chooseOpenOption(page, /^Wedding & events$/);
      const rcTripOptions = await openSelect(page, '[role="dialog"] #rc-rule-0-trip');
      expect(rcTripOptions).toEqual(['Any trip type', 'Wedding & Events']);
      await chooseOpenOption(page, /^Wedding & Events$/);
      await expect(rcModal.getByTestId('rate-rule-summary-0')).toContainText(
        'Applies to Wedding & events · Wedding & Events — ₹8,999 per day · min 1',
      );

      // Rule 2: generic fallback rule (no targeting).
      await rcModal.getByRole('button', { name: 'Add rule' }).click();
      await expect(rcModal.getByTestId('rate-rule-editor-1')).toBeVisible();
      await pickSelect(page, '[role="dialog"] #rc-rule-1-unit', /^km$/);
      await rcModal.locator('#rc-rule-1-base').fill('22');
      await expect(rcModal.getByTestId('rate-rule-summary-1')).toContainText(
        'Applies to All rental models · All trip types — ₹22 per km',
      );

      // Dry-run preview: shows which packages and bookings these rules apply to.
      const previewWait = page.waitForResponse(
        (r) => r.url().endsWith('/api/v1/rate-cards/preview') && r.request().method() === 'POST',
        { timeout: 20_000 },
      );
      await rcModal.getByTestId('rate-preview-btn').click();
      expect((await previewWait).status()).toBeLessThan(300);
      const previewBox = rcModal.getByTestId('rate-rule-preview');
      await expect(previewBox).toBeVisible();
      await expect(previewBox).toContainText('2 package(s) · 1 booking(s) match');
      await expect(rcModal.getByTestId('rate-preview-package')).toHaveCount(2);
      const weddingPreviewPkg = previewBox
        .getByTestId('rate-preview-package')
        .filter({ hasText: 'Wedding Special Sedan' });
      await expect(weddingPreviewPkg).toContainText('Rule 1 · Wedding & events · Wedding & Events');
      await expect(weddingPreviewPkg).toContainText('Rule 2 · All rental models · All trip types');
      const legacyPreviewPkg = previewBox
        .getByTestId('rate-preview-package')
        .filter({ hasText: 'Legacy All Trips' });
      await expect(legacyPreviewPkg).toContainText('Rule 2 · All rental models · All trip types');
      await expect(legacyPreviewPkg).not.toContainText('Rule 1');
      const previewBooking = rcModal.getByTestId('rate-preview-booking');
      await expect(previewBooking).toHaveCount(1);
      await expect(previewBooking).toContainText(bookingNumber);
      await expect(previewBooking).toContainText('Rule 1 · Wedding & events · Wedding & Events');
      await shot('05-rate-card-editor-preview.png');

      const rcSaveWait = page.waitForResponse(
        (r) => r.url().endsWith('/api/v1/rate-cards') && r.request().method() === 'POST',
        { timeout: 20_000 },
      );
      await rcModal.getByRole('button', { name: 'Save rate card' }).click();
      expect((await rcSaveWait).status()).toBe(201);
      await expect(rcModal).toBeHidden({ timeout: 15_000 });

      const rateCard = page.locator('main section.card').filter({ hasText: 'Wedding Premium Rate' });
      await expect(rateCard).toBeVisible({ timeout: 15_000 });
      await expect(rateCard.getByTestId('rate-rule-scope')).toHaveCount(2);
      await expect(rateCard.getByTestId('rate-rule-scope').nth(0)).toHaveText('Wedding & events · Wedding & Events');
      await expect(rateCard.getByTestId('rate-rule-scope').nth(1)).toHaveText('All rental models · All trip types');
      await expect(rateCard).toContainText('₹8,999');
      await shot('06-rate-cards-saved.png');

      const cards = listOf((await apiGet(request, owner, '/rate-cards')).body);
      const savedCard = cards.find((c: any) => c.name === 'Wedding Premium Rate');
      expect(savedCard?._id, JSON.stringify(cards).slice(0, 400)).toBeTruthy();
      expect(savedCard.rules).toHaveLength(2);
      expect(savedCard.rules[0]).toEqual(expect.objectContaining({
        unit: 'day', baseRate: 8999, minUnits: 1, rentalModel: 'wedding', tripType: 'event',
      }));
      expect(savedCard.rules[1]).toEqual(expect.objectContaining({ unit: 'km', baseRate: 22 }));
      expect(savedCard.rules[1].rentalModel).toBeUndefined();
      expect(savedCard.rules[1].tripType).toBeUndefined();

      // The saved targeting drives real pricing: the wedding/day booking uses the targeted
      // ₹8,999/day rule while a self-drive/day quote on the same card falls back to the generic rule.
      const weddingQuote = await apiPost(request, owner, '/quotes', {
        branchId,
        customerId,
        vehicleCategory: 'Sedan',
        assetClass: 'car',
        rentalModel: 'wedding',
        tripType: 'event',
        rateCardId: String(savedCard._id),
        rateUnit: 'day',
        units: 2,
        bookingType: 'one-way',
        trip: { pickup: 'Hitech City', drop: 'Gachibowli' },
      });
      expect(weddingQuote.status, JSON.stringify(weddingQuote.body).slice(0, 500)).toBeLessThan(300);
      expect(String(weddingQuote.body?.rateCardId)).toBe(String(savedCard._id));
      expect(weddingQuote.body?.usageTerms?.unit).toBe('day');
      expect(Number(weddingQuote.body?.subtotal)).toBeCloseTo(17998, 2);

      const selfDriveQuote = await apiPost(request, owner, '/quotes', {
        branchId,
        customerId,
        vehicleCategory: 'Sedan',
        assetClass: 'car',
        rentalModel: 'selfDrive',
        tripType: 'daily',
        rateCardId: String(savedCard._id),
        rateUnit: 'day',
        units: 1,
        bookingType: 'one-way',
        trip: { pickup: 'Hitech City', drop: 'Gachibowli' },
      });
      expect(selfDriveQuote.status, JSON.stringify(selfDriveQuote.body).slice(0, 500)).toBeLessThan(300);
      expect(selfDriveQuote.body?.usageTerms?.unit).toBe('km');
      expect(Number(selfDriveQuote.body?.subtotal)).toBeCloseTo(22, 2);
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
