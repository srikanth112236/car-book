import { test, expect } from '@playwright/test';
import { API_BASE, apiDelete, apiGet, apiPatch, apiPost, loginAs } from './helpers';

test.describe.configure({ timeout: 180_000 });

test.describe('Services & pricing (service catalogue)', () => {
  test('owner enables, disables and configures services; values persist and invalid codes are rejected', async ({ page, request }) => {
    const platform = await loginAs(request, 'platform');
    const suffix = `${Date.now()}`.slice(-7);
    const businessName = `Catalogue Test Rentals ${suffix}`;
    const adminEmail = `e2e.catalogue.${suffix}@example.com`;
    const adminPassword = 'VedaOwner#2026!';
    let tenantId = '';
    let token = '';

    try {
      // 1. Provision and activate a temporary workspace.
      const created = await apiPost(request, platform.token, '/superadmin/tenants', {
        name: businessName,
        adminEmail,
        adminName: 'Catalogue Owner',
        adminPhone: '9876543210',
        adminPassword,
        planCode: 'starter_single',
      });
      expect(created.status, JSON.stringify(created.body).slice(0, 600)).toBe(201);
      tenantId = String(created.body?.tenant?._id || '');
      expect(tenantId).toBeTruthy();
      const activated = await apiPatch(request, platform.token, `/superadmin/tenants/${tenantId}/activate-subscription`, { days: 7 });
      expect(activated.status, JSON.stringify(activated.body).slice(0, 400)).toBe(200);

      // 2. Sign in through the API, finish onboarding and mark the splash as seen
      //    so the browser session opens directly on the dashboard.
      const login = await apiPost(request, undefined, '/auth/login', { email: adminEmail, password: adminPassword });
      expect(login.status, JSON.stringify(login.body).slice(0, 400)).toBeLessThan(300);
      token = String(login.body?.accessToken || '');
      expect(token).toBeTruthy();

      const complete = await apiPost(request, token, '/onboarding/complete', {
        business: { companyName: businessName, city: 'Hyderabad', state: 'Telangana' },
        branch: { name: 'Catalogue Hub', code: 'CAT-01', city: 'Hyderabad' },
        enabledAssetClasses: ['car', 'bike'],
        rentalModels: ['selfDrive', 'chauffeur'],
      });
      expect(complete.status, JSON.stringify(complete.body).slice(0, 500)).toBeLessThan(300);
      const splash = await apiPost(request, token, '/onboarding/splash-seen', {});
      expect(splash.status).toBeLessThan(300);

      // 3. Before any row exists, GET derives the catalogue from onboarding choices.
      const initial = await apiGet(request, token, '/service-offerings');
      expect(initial.status).toBe(200);
      expect(initial.body.summary).toEqual({ total: 10, enabled: 2 });
      const selfDrive = initial.body.offerings.find((o: any) => o.rentalModel === 'selfDrive');
      const chauffeur = initial.body.offerings.find((o: any) => o.rentalModel === 'chauffeur');
      expect(selfDrive).toEqual(expect.objectContaining({ configured: false, enabled: true }));
      expect(chauffeur).toEqual(expect.objectContaining({ configured: false, enabled: true, assetClasses: ['car'] }));

      // 4. Open the settings page in the browser.
      await page.goto('/login');
      await page.locator('#email').fill(adminEmail);
      await page.locator('#password').fill(adminPassword);
      await page.getByRole('button', { name: /sign in/i }).click();
      await page.waitForURL(/\/admin\/dashboard/, { timeout: 25_000 });
      await page.goto('/admin/settings/services');
      await expect(page.getByRole('heading', { name: 'Services & pricing' })).toBeVisible({ timeout: 15_000 });
      await expect(page.getByText('2 of 10 services enabled')).toBeVisible();

      // 5. Disable chauffeur-driven, enable outstation and configure it.
      const chauffeurCard = page.getByTestId('offering-chauffeur');
      await chauffeurCard.getByRole('switch', { name: 'Enable Chauffeur-driven' }).click();
      await expect(page.getByText('1 of 10 services enabled')).toBeVisible();

      const outstationCard = page.getByTestId('offering-outstation');
      await outstationCard.getByRole('switch', { name: 'Enable Outstation trips' }).click();
      await expect(page.getByText('2 of 10 services enabled')).toBeVisible();

      await outstationCard.getByRole('button', { name: 'Tempo & Traveller' }).click();
      await outstationCard.getByRole('button', { name: 'Show all 19 trip types' }).click();
      await outstationCard.getByRole('button', { name: 'Daily', exact: true }).click();
      await outstationCard.locator('#outstation-rate-unit').click();
      await page.getByRole('button', { name: 'Per trip', exact: true }).click();
      await outstationCard.locator('#outstation-deposit').fill('4500');
      await outstationCard.locator('#outstation-driver-per-day').fill('850');

      await page.getByRole('button', { name: 'Save changes' }).first().click();
      await expect(page.getByText('Services & pricing saved')).toBeVisible({ timeout: 10_000 });

      // 6. Reload and confirm the server returned the persisted configuration.
      await page.reload();
      await expect(page.getByRole('heading', { name: 'Services & pricing' })).toBeVisible({ timeout: 15_000 });
      await expect(page.getByText('2 of 10 services enabled')).toBeVisible();
      const savedChauffeur = page.getByTestId('offering-chauffeur');
      await expect(savedChauffeur.getByRole('switch', { name: 'Enable Chauffeur-driven' })).toHaveAttribute('aria-checked', 'false');
      const savedOutstation = page.getByTestId('offering-outstation');
      await expect(savedOutstation.locator('#outstation-deposit')).toHaveValue('4500');
      await expect(savedOutstation.locator('#outstation-driver-per-day')).toHaveValue('850');
      await expect(savedOutstation.locator('#outstation-rate-unit')).toContainText('Per trip');
      await expect(savedOutstation.getByRole('button', { name: 'Tempo & Traveller' })).toHaveAttribute('aria-pressed', 'true');
      await expect(savedOutstation.getByRole('button', { name: 'Daily', exact: true })).toHaveAttribute('aria-pressed', 'true');

      // 7. API reflects the saved rows and rejects unknown codes / disabling everything.
      const after = await apiGet(request, token, '/service-offerings');
      expect(after.status).toBe(200);
      const outstation = after.body.offerings.find((o: any) => o.rentalModel === 'outstation');
      expect(outstation).toEqual(expect.objectContaining({ configured: true, enabled: true }));
      expect(outstation.assetClasses).toEqual(['car', 'tempo']);
      expect(outstation.tripTypes).toEqual(['outstation-oneway', 'outstation-roundtrip', 'daily']);
      expect(outstation.defaults).toEqual(expect.objectContaining({ rateUnit: 'trip', deposit: 4500, driverPerDay: 850 }));
      expect(after.body.offerings.find((o: any) => o.rentalModel === 'chauffeur').enabled).toBe(false);

      const invalidTrip = await apiPatch(request, token, '/service-offerings/outstation', { tripTypes: ['moon-tour'] });
      expect(invalidTrip.status).toBe(400);
      expect(String(invalidTrip.body?.message || '')).toMatch(/Unknown trip type/);
      const invalidVehicle = await apiPatch(request, token, '/service-offerings/outstation', { assetClasses: ['spaceship'] });
      expect(invalidVehicle.status).toBe(400);
      const unknownModel = await apiPatch(request, token, '/service-offerings/spaceship', { enabled: true });
      expect(unknownModel.status).toBe(400);

      const bulkOff = await request.put(`${API_BASE}/service-offerings`, {
        headers: { Authorization: `Bearer ${token}` },
        data: {
          offerings: after.body.offerings.map((o: any) => ({
            rentalModel: o.rentalModel,
            enabled: false,
            assetClasses: o.assetClasses,
            tripTypes: o.tripTypes,
          })),
        },
      });
      expect(bulkOff.status()).toBe(400);
      const bulkOffBody = await bulkOff.json();
      expect(String(bulkOffBody?.message || '')).toMatch(/Enable at least one service/);

      // Non-settings roles may read the catalogue but not change it.
      const booking = await loginAs(request, 'booking');
      const readOnly = await apiGet(request, booking.token, '/service-offerings');
      expect(readOnly.status).toBe(200);
      const forbidden = await apiPatch(request, booking.token, '/service-offerings/outstation', { enabled: false });
      expect(forbidden.status).toBe(403);
    } finally {
      if (tenantId) {
        await apiDelete(request, platform.token, `/superadmin/tenants/${tenantId}`).catch(() => undefined);
      }
    }
  });
});
