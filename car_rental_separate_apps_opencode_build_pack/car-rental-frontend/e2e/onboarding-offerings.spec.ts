import { test, expect } from '@playwright/test';
import { apiDelete, apiGet, apiPatch, apiPost, loginAs } from './helpers';

test.describe.configure({ timeout: 180_000 });

test.describe('Onboarding service offerings (P2)', () => {
  test('wizard configures services, generates packages per model × vehicle class, and persists the catalogue', async ({ page, request }) => {
    const platform = await loginAs(request, 'platform');
    const suffix = `${Date.now()}`.slice(-7);
    const businessName = `P2 Offering Rentals ${suffix}`;
    const adminEmail = `e2e.p2offering.${suffix}@example.com`;
    const adminPassword = 'VedaOwner#2026!';
    let tenantId = '';

    try {
      // 1. Provision and activate a temporary workspace.
      const created = await apiPost(request, platform.token, '/superadmin/tenants', {
        name: businessName,
        adminEmail,
        adminName: 'P2 Offering Owner',
        adminPhone: '9876543210',
        adminPassword,
        planCode: 'starter_single',
      });
      expect(created.status, JSON.stringify(created.body).slice(0, 600)).toBe(201);
      tenantId = String(created.body?.tenant?._id || '');
      expect(tenantId).toBeTruthy();
      const activated = await apiPatch(request, platform.token, `/superadmin/tenants/${tenantId}/activate-subscription`, { days: 7 });
      expect(activated.status, JSON.stringify(activated.body).slice(0, 400)).toBe(200);

      // 2. Sign in and open the wizard.
      await page.goto('/login');
      await page.locator('#email').fill(adminEmail);
      await page.locator('#password').fill(adminPassword);
      await page.getByRole('button', { name: /sign in/i }).click();
      await page.waitForURL(/\/admin\/get-started/, { timeout: 25_000 });
      await expect(page.getByRole('heading', { name: 'Your business' })).toBeVisible({ timeout: 15_000 });

      // Step 1 — business & hub
      await page.locator('#ob-company').fill(businessName);
      await page.locator('#ob-phone').fill('+91 98765 43210');
      await page.locator('#ob-email').fill(`hello.p2.${suffix}@example.com`);
      await page.locator('#ob-city').fill('Hyderabad');
      await page.locator('#ob-state').fill('Telangana');
      await page.locator('#ob-branch-name').fill('P2 Main Hub');
      await page.locator('#ob-branch-code').fill('P2-01');
      await page.locator('#ob-branch-city').fill('Hyderabad');
      await page.getByRole('button', { name: /^Continue/ }).click();
      await expect(page.getByRole('heading', { name: 'Your fleet' })).toBeVisible();

      // Step 2 — vehicles: cars (default) + buses, quick-add with class-specific specs
      await page.getByRole('button', { name: /Buses & Coaches/ }).click();
      await page.getByRole('button', { name: /Add vehicle/ }).click();
      await page.locator('#veh-reg-0').fill('TS09P2CAR1');
      await page.locator('#veh-model-0').fill('Honda City');
      await page.locator('#veh-price-0').fill('2600');
      const classSpecs = page.locator('details', { hasText: 'Class-specific specs for Cars & SUVs' });
      await expect(classSpecs).toBeVisible({ timeout: 10_000 });
      await classSpecs.locator('summary').click();
      await page.locator('#veh-0-attr-chassisNo').fill('CHASSIS-P2-001');
      await page.locator('#veh-0-attr-luggage').fill('3');
      await page.getByRole('button', { name: /^Continue/ }).click();
      await expect(page.getByRole('heading', { name: 'What you rent' })).toBeVisible();

      // Step 3 — rental models with inline vehicle/trip sub-options
      await page.getByRole('button', { name: /Self-drive rentals/ }).click();
      await page.getByRole('button', { name: /Airport transfers/ }).click();
      await page.getByRole('button', { name: /Wedding & events/ }).click();
      await page.getByRole('button', { name: /Bus & staff transport/ }).click();

      const airportPanel = page.getByTestId('offering-config-airportTransfer');
      await expect(airportPanel).toBeVisible();
      await expect(airportPanel.getByRole('button', { name: 'Cars & SUVs', exact: true })).toHaveAttribute('aria-pressed', 'true');
      await expect(airportPanel.getByRole('button', { name: 'Buses & Coaches', exact: true })).toHaveAttribute('aria-pressed', 'true');
      const pickupChip = airportPanel.getByRole('button', { name: 'Airport pickup', exact: true });
      await expect(pickupChip).toHaveAttribute('aria-pressed', 'true');
      await pickupChip.click();
      await expect(pickupChip).toHaveAttribute('aria-pressed', 'false');
      await pickupChip.click();
      await expect(pickupChip).toHaveAttribute('aria-pressed', 'true');

      const weddingPanel = page.getByTestId('offering-config-wedding');
      await expect(weddingPanel).toBeVisible();
      const weddingCarChip = weddingPanel.getByRole('button', { name: 'Cars & SUVs', exact: true });
      await weddingCarChip.click();
      await expect(weddingCarChip).toHaveAttribute('aria-pressed', 'false');
      await weddingPanel.getByRole('button', { name: /Show all \d+ trip types/ }).click();
      const tourChip = weddingPanel.getByRole('button', { name: 'Tour package', exact: true });
      await tourChip.click();
      await expect(tourChip).toHaveAttribute('aria-pressed', 'true');

      await page.getByRole('button', { name: /^Continue/ }).click();
      await expect(page.getByRole('heading', { name: 'Rental packages' })).toBeVisible();

      // Step 4 — starter packages grouped per model × serving vehicle class
      await expect(page.locator('#pkg-name-0')).toHaveValue('Sedan 8H / 80KM');
      await expect(page.locator('#pkg-model-0')).toHaveValue('selfDrive');
      const busStaffGroup = page.getByTestId('pkg-group-busStaff');
      await expect(busStaffGroup).toContainText('Bus & staff transport');
      await expect(busStaffGroup.locator('input[id^="pkg-name-"]').first()).toHaveValue('Bus Staff Route');
      await expect(page.locator('[data-testid="pkg-group-airportTransfer"] input[id^="pkg-name-"]').first()).toHaveValue('Sedan Airport Pickup');
      const weddingGroup = page.getByTestId('pkg-group-wedding');
      await expect(weddingGroup.locator('input[id^="pkg-name-"]')).toHaveCount(1);
      await expect(weddingGroup.locator('input[id^="pkg-name-"]')).toHaveValue('Bus Wedding & Events');
      await page.locator('#pkg-base-0').fill('2799');
      await page.getByRole('button', { name: /^Continue/ }).click();
      await expect(page.getByRole('heading', { name: 'Timings & costs' })).toBeVisible();

      // Step 5 — global rules + per-service defaults
      await page.locator('#ob-min-hours').fill('6');
      await page.getByText('Advanced: per service defaults', { exact: true }).first().click();
      const airportDefaults = page.getByTestId('ob-offering-defaults-airportTransfer');
      await airportDefaults.locator('summary').click();
      await page.locator('#ob-off-airportTransfer-included-km').fill('45');
      await page.locator('#ob-off-airportTransfer-deposit').fill('1500');
      await page.locator('#ob-off-airportTransfer-night-charge').fill('250');
      await page.getByRole('button', { name: /^Continue/ }).click();
      await expect(page.getByRole('heading', { name: 'Your team' })).toBeVisible();

      // Step 6 — no team invite
      await page.getByRole('button', { name: /^Continue/ }).click();
      await expect(page.getByRole('heading', { name: 'Review & finish' })).toBeVisible();
      await expect(page.getByText('Everything look right?')).toBeVisible({ timeout: 10_000 });

      // Step 7 — review matrix reflects the configured services
      const reviewText = await page.locator('main').innerText();
      expect(reviewText).toContain('Rental models & services');
      expect(reviewText).toContain('Airport transfers — Cars & SUVs, Buses & Coaches · Airport Drop, Airport Transfer, Airport Pickup');
      expect(reviewText).toContain('Wedding & events — Buses & Coaches · Wedding & Events, Tour Package');
      expect(reviewText).toContain('Bus Staff Route');
      await page.getByRole('button', { name: /Finish setup/ }).click();

      const skipSplash = page.getByRole('button', { name: 'Skip animation' });
      await expect(skipSplash).toBeEnabled({ timeout: 8_000 });
      await skipSplash.click();
      await page.waitForURL(/\/admin\/dashboard/, { timeout: 25_000 });

      // 3. Verify the persisted catalogue, settings, packages and vehicle specs through the API.
      const login = await apiPost(request, undefined, '/auth/login', { email: adminEmail, password: adminPassword });
      expect(login.status, JSON.stringify(login.body).slice(0, 400)).toBe(200);
      const token = String(login.body?.accessToken || '');
      expect(token).toBeTruthy();

      const offeringsRes = await apiGet(request, token, '/service-offerings');
      expect(offeringsRes.status).toBe(200);
      expect(offeringsRes.body.summary).toEqual({ total: 10, enabled: 4 });
      expect(
        offeringsRes.body.offerings.filter((o: any) => o.enabled).map((o: any) => o.rentalModel),
      ).toEqual(['selfDrive', 'airportTransfer', 'wedding', 'busStaff']);
      const airport = offeringsRes.body.offerings.find((o: any) => o.rentalModel === 'airportTransfer');
      expect(airport).toEqual(expect.objectContaining({ configured: true, enabled: true, assetClasses: ['car', 'bus'] }));
      expect(airport.tripTypes).toEqual(['airport-drop', 'airport-transfer', 'airport-pickup']);
      expect(airport.defaults).toEqual(expect.objectContaining({ rateUnit: 'trip', includedKm: 45, deposit: 1500, nightCharge: 250 }));
      const wedding = offeringsRes.body.offerings.find((o: any) => o.rentalModel === 'wedding');
      expect(wedding.assetClasses).toEqual(['bus']);
      expect(wedding.tripTypes).toEqual(['event', 'tour']);

      const settingsRes = await apiGet(request, token, '/settings');
      expect(settingsRes.body.rentalModels).toEqual(['selfDrive', 'airportTransfer', 'wedding', 'busStaff']);
      expect(settingsRes.body.bookingRules.minRentalHours).toBe(6);

      const packagesRes = await apiGet(request, token, '/packages/all');
      const packages = Array.isArray(packagesRes.body) ? packagesRes.body : packagesRes.body?.data ?? [];
      expect(packages.find((pkg: any) => pkg.name === 'Sedan 8H / 80KM')).toEqual(expect.objectContaining({
        rentalModel: 'selfDrive', tripType: 'Local Rental (Hourly)', basePrice: 2799,
      }));
      expect(packages.find((pkg: any) => pkg.name === 'Bus Staff Route')).toEqual(expect.objectContaining({
        rentalModel: 'busStaff', tripType: 'Staff Route',
      }));
      expect(packages.find((pkg: any) => pkg.name === 'Sedan Airport Pickup')).toEqual(expect.objectContaining({
        rentalModel: 'airportTransfer',
      }));
      expect(packages.find((pkg: any) => pkg.name === 'Bus Wedding & Events')).toEqual(expect.objectContaining({
        rentalModel: 'wedding',
      }));
      expect(packages.find((pkg: any) => pkg.name === 'Sedan Wedding & Events')).toBeUndefined();

      const vehiclesRes = await apiGet(request, token, '/vehicles?limit=10');
      const vehicles = Array.isArray(vehiclesRes.body) ? vehiclesRes.body : vehiclesRes.body?.data ?? [];
      expect(vehicles.find((vehicle: any) => vehicle.registrationNumber === 'TS09P2CAR1')).toEqual(expect.objectContaining({
        model: 'Honda City',
        assetClass: 'car',
        attrs: expect.objectContaining({ chassisNo: 'CHASSIS-P2-001', luggage: 3 }),
      }));
    } finally {
      if (tenantId) {
        await apiDelete(request, platform.token, `/superadmin/tenants/${tenantId}`).catch(() => undefined);
      }
    }
  });
});
