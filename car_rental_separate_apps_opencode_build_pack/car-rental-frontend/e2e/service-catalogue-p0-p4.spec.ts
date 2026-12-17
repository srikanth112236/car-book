import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { apiDelete, apiGet, apiPatch, apiPost, loginAs } from './helpers';

test.describe.configure({ timeout: 240_000 });

const SHOT_DIR = path.resolve(process.cwd(), 'test-results', 'demo-p0-p4');

test.describe('Master demo — Service Catalogue P0 → P4', () => {
  test('one live story: onboarding wizard, splash, Services & pricing, not-bookable packages, booking wizard dynamic fields + CaaS, strict API gates', async ({ page, request }) => {
    fs.mkdirSync(SHOT_DIR, { recursive: true });
    const shot = async (name: string) => {
      await page.screenshot({ path: path.join(SHOT_DIR, name), fullPage: true });
    };

    const platform = await loginAs(request, 'platform');
    const suffix = `${Date.now()}`.slice(-7);
    const businessName = `Demo Catalogue Rentals ${suffix}`;
    const adminEmail = `e2e.p0p4.${suffix}@example.com`;
    const adminPassword = 'VedaOwner#2026!';
    let tenantId = '';

    try {
      // ---------- Provision + activate a temporary workspace ----------
      const created = await apiPost(request, platform.token, '/superadmin/tenants', {
        name: businessName,
        adminEmail,
        adminName: 'Demo Catalogue Owner',
        adminPhone: '9876543210',
        adminPassword,
        planCode: 'starter_single',
      });
      expect(created.status, JSON.stringify(created.body).slice(0, 600)).toBe(201);
      tenantId = String(created.body?.tenant?._id || '');
      expect(tenantId).toBeTruthy();
      expect((await apiPatch(request, platform.token, `/superadmin/tenants/${tenantId}/activate-subscription`, { days: 7 })).status).toBe(200);

      // ---------- P0/P2: onboarding wizard ----------
      await page.goto('/login');
      await page.locator('#email').fill(adminEmail);
      await page.locator('#password').fill(adminPassword);
      await page.getByRole('button', { name: /sign in/i }).click();
      await page.waitForURL(/\/admin\/get-started/, { timeout: 25_000 });
      await expect(page.getByRole('heading', { name: 'Your business' })).toBeVisible({ timeout: 15_000 });

      await page.locator('#ob-company').fill(businessName);
      await page.locator('#ob-phone').fill('+91 98765 43210');
      await page.locator('#ob-email').fill(`hello.demo.${suffix}@example.com`);
      await page.locator('#ob-city').fill('Hyderabad');
      await page.locator('#ob-state').fill('Telangana');
      await page.locator('#ob-branch-name').fill('Demo Main Hub');
      await page.locator('#ob-branch-code').fill('DM-01');
      await page.locator('#ob-branch-city').fill('Hyderabad');
      await shot('01-onboarding-business.png');
      await page.getByRole('button', { name: /^Continue/ }).click();
      await expect(page.getByRole('heading', { name: 'Your fleet' })).toBeVisible();

      // Step 2 — Cars & SUVs (default) + Buses & Coaches, quick-add with class-specific specs
      await page.getByRole('button', { name: /Buses & Coaches/ }).click();
      await page.getByRole('button', { name: /Add vehicle/ }).click();
      await page.locator('#veh-reg-0').fill('TS09P0CAR1');
      await page.locator('#veh-model-0').fill('Honda City');
      await page.locator('#veh-price-0').fill('2600');
      const classSpecs = page.locator('details', { hasText: 'Class-specific specs for Cars & SUVs' });
      await expect(classSpecs).toBeVisible({ timeout: 10_000 });
      await classSpecs.locator('summary').click();
      await page.locator('#veh-0-attr-chassisNo').fill('CHASSIS-P0-P4-001');
      await page.locator('#veh-0-attr-luggage').fill('3');
      await shot('02-onboarding-fleet-specs.png');
      await page.getByRole('button', { name: /^Continue/ }).click();
      await expect(page.getByRole('heading', { name: 'What you rent' })).toBeVisible();

      // Step 3 — six services with inline vehicle/trip sub-options
      for (const name of [
        /Self-drive rentals/,
        /Airport transfers/,
        /Wedding & events/,
        /Bus & staff transport/,
        /Monthly subscription/,
        /Corporate & employee transport/,
      ]) {
        await page.getByRole('button', { name }).click();
      }
      const airportPanel = page.getByTestId('offering-config-airportTransfer');
      await expect(airportPanel.getByRole('button', { name: 'Cars & SUVs', exact: true })).toHaveAttribute('aria-pressed', 'true');
      await expect(airportPanel.getByRole('button', { name: 'Buses & Coaches', exact: true })).toHaveAttribute('aria-pressed', 'true');
      const weddingPanel = page.getByTestId('offering-config-wedding');
      await weddingPanel.getByRole('button', { name: 'Cars & SUVs', exact: true }).click();
      await expect(weddingPanel.getByRole('button', { name: 'Cars & SUVs', exact: true })).toHaveAttribute('aria-pressed', 'false');
      await weddingPanel.getByRole('button', { name: /Show all \d+ trip types/ }).click();
      const tourChip = weddingPanel.getByRole('button', { name: 'Tour package', exact: true });
      await tourChip.click();
      await expect(tourChip).toHaveAttribute('aria-pressed', 'true');
      const monthlyPanel = page.getByTestId('offering-config-monthlySubscription');
      await expect(monthlyPanel.getByText('Monthly subscriptions are fulfilled by CaaS plans.')).toBeVisible();
      await expect(monthlyPanel.getByRole('link', { name: 'Set up subscription plans' })).toBeVisible();
      await shot('03-onboarding-services.png');
      await page.getByRole('button', { name: /^Continue/ }).click();
      await expect(page.getByRole('heading', { name: 'Rental packages' })).toBeVisible();

      // Step 4 — starter packages per model × serving vehicle class, grouped
      await expect(page.locator('#pkg-name-0')).toHaveValue('Sedan 8H / 80KM');
      await expect(page.locator('#pkg-model-0')).toHaveValue('selfDrive');
      await expect(page.getByTestId('pkg-group-busStaff').locator('input[id^="pkg-name-"]').first()).toHaveValue('Bus Staff Route');
      await expect(page.getByTestId('pkg-group-monthlySubscription').locator('input[id^="pkg-name-"]').first()).toHaveValue('Sedan Monthly Subscription');
      const weddingGroup = page.getByTestId('pkg-group-wedding');
      await expect(weddingGroup.locator('input[id^="pkg-name-"]')).toHaveCount(1);
      await expect(weddingGroup.locator('input[id^="pkg-name-"]')).toHaveValue('Bus Wedding & Events');
      await shot('04-onboarding-packages.png');
      await page.getByRole('button', { name: /^Continue/ }).click();
      await expect(page.getByRole('heading', { name: 'Timings & costs' })).toBeVisible();

      // Step 5 — global timings + per-service defaults
      await page.locator('#ob-min-hours').fill('6');
      await page.getByText('Advanced: per service defaults', { exact: true }).first().click();
      const airportDefaults = page.getByTestId('ob-offering-defaults-airportTransfer');
      await airportDefaults.locator('summary').click();
      await page.locator('#ob-off-airportTransfer-included-km').fill('45');
      await page.locator('#ob-off-airportTransfer-deposit').fill('1500');
      await page.getByRole('button', { name: /^Continue/ }).click();
      await expect(page.getByRole('heading', { name: 'Your team' })).toBeVisible();

      // Step 6 — skip team invite
      await page.getByRole('button', { name: /^Continue/ }).click();
      await expect(page.getByRole('heading', { name: 'Review & finish' })).toBeVisible();
      await expect(page.getByText('Everything look right?')).toBeVisible({ timeout: 10_000 });

      // Step 7 — review matrix + CaaS note
      const reviewText = await page.locator('main').innerText();
      expect(reviewText).toContain('Rental models & services');
      expect(reviewText).toContain('Airport transfers — Cars & SUVs, Buses & Coaches · Airport Pickup, Airport Drop, Airport Transfer');
      expect(reviewText).toContain('Bus Staff Route');
      expect(reviewText).toContain('Monthly subscription plans are fulfilled by CaaS plans');
      await shot('05-onboarding-review.png');
      await page.getByRole('button', { name: /Finish setup/ }).click();

      // Setup splash → skip after 2s → dashboard
      const splash = page.getByTestId('workspace-setup-splash');
      await expect(splash).toBeVisible({ timeout: 15_000 });
      await shot('06-setup-splash.png');
      const skipSplash = page.getByRole('button', { name: 'Skip animation' });
      await expect(skipSplash).toBeEnabled({ timeout: 8_000 });
      await skipSplash.click();
      await page.waitForURL(/\/admin\/dashboard/, { timeout: 25_000 });
      await expect(page.locator('main')).toBeVisible();

      // ---------- API context for the owner ----------
      const login = await apiPost(request, undefined, '/auth/login', { email: adminEmail, password: adminPassword });
      expect(login.status).toBe(200);
      const token = String(login.body?.accessToken || '');
      expect(token).toBeTruthy();
      const branchesRes = await apiGet(request, token, '/branches');
      const branches = Array.isArray(branchesRes.body) ? branchesRes.body : branchesRes.body?.data ?? [];
      const branchId = String(branches[0]?._id || '');
      expect(branchId).toBeTruthy();

      // Onboarding persisted 6 enabled services.
      const catalogue = await apiGet(request, token, '/service-offerings');
      expect(catalogue.body.summary).toEqual({ total: 10, enabled: 6 });

      // Create an allowed self-drive package for the "not bookable" demo later.
      const pkg = await apiPost(request, token, '/packages', {
        name: 'Self-drive Sedan Daily', vehicleCategory: 'Sedan', assetClass: 'car', rentalModel: 'selfDrive',
        tripType: 'Daily Rental', hours: 8, km: 100, basePrice: 2499, extraKmRate: 18, extraHourRate: 250,
        driverAllowance: 0, driverPerDay: 0,
      });
      expect(pkg.status, JSON.stringify(pkg.body).slice(0, 400)).toBeLessThan(300);
      expect(String(pkg.body?.rentalModel)).toBe('selfDrive');

      // ---------- P1: Settings → Services & pricing ----------
      await page.goto('/admin/settings/services');
      await expect(page.getByRole('heading', { name: 'Services & pricing' })).toBeVisible({ timeout: 15_000 });
      await expect(page.getByText('6 of 10 services enabled')).toBeVisible();
      const chauffeurCard = page.getByTestId('offering-chauffeur');
      await chauffeurCard.getByRole('switch', { name: 'Enable Chauffeur-driven' }).click();
      await expect(page.getByText('7 of 10 services enabled')).toBeVisible();
      const selfDriveCard = page.getByTestId('offering-selfDrive');
      await selfDriveCard.getByRole('switch', { name: 'Enable Self-drive rentals' }).click();
      await expect(page.getByText('6 of 10 services enabled')).toBeVisible();
      await shot('07-settings-services.png');
      await page.getByRole('button', { name: 'Save changes' }).first().click();
      await expect(page.getByText('Services & pricing saved')).toBeVisible({ timeout: 10_000 });

      // ---------- P3: existing package stays visible but is "Not bookable" ----------
      await page.goto('/admin/packages');
      await expect(page.getByText('Self-drive Sedan Daily').first()).toBeVisible({ timeout: 15_000 });
      await expect(page.getByText('Not bookable').first()).toBeVisible({ timeout: 10_000 });
      await expect(page.getByText(/Self-drive rentals is disabled/).first()).toBeVisible();
      await shot('08-packages-not-bookable.png');

      // Re-enable self-drive again in Settings.
      await page.goto('/admin/settings/services');
      await expect(page.getByRole('heading', { name: 'Services & pricing' })).toBeVisible({ timeout: 15_000 });
      await page.getByTestId('offering-selfDrive').getByRole('switch', { name: 'Enable Self-drive rentals' }).click();
      await expect(page.getByText('7 of 10 services enabled')).toBeVisible();
      await page.getByRole('button', { name: 'Save changes' }).first().click();
      await expect(page.getByText('Services & pricing saved')).toBeVisible({ timeout: 10_000 });

      // ---------- P3/P4: booking wizard dynamic fields + CaaS banner ----------
      const customer = await apiPost(request, token, '/customers', { name: 'Demo Flow Customer', phone: '9876501234' });
      expect(customer.status, JSON.stringify(customer.body).slice(0, 400)).toBeLessThan(300);
      const customerId = String(customer.body?._id || customer.body?.data?._id || '');
      expect(customerId).toBeTruthy();
      const quoteRes = await apiPost(request, token, '/quotes', {
        branchId, customerId, vehicleCategory: 'Sedan', assetClass: 'car', rentalModel: 'selfDrive', tripType: 'daily',
        bookingType: 'one-way', trip: { pickup: 'Hitech City', drop: 'Secunderabad' }, rateUnit: 'day', units: 1,
      });
      expect(quoteRes.status, JSON.stringify(quoteRes.body).slice(0, 400)).toBeLessThan(300);
      const quoteId = String(quoteRes.body?._id || '');
      expect(quoteId).toBeTruthy();

      await page.goto('/admin/bookings/new');
      await expect(page.getByRole('list', { name: 'Booking steps' })).toBeVisible({ timeout: 15_000 });
      // Pick the API-created customer from the wizard's customer combobox.
      await page.getByRole('button', { name: 'Customer', exact: true }).click();
      await page
        .getByRole('listbox', { name: 'Customer' })
        .getByRole('button', { name: /Demo Flow Customer/ })
        .click();
      await expect(page.getByRole('button', { name: 'Customer', exact: true })).toContainText('Demo Flow Customer');
      await page.getByRole('button', { name: 'Continue' }).click();
      await expect(page.locator('#bw-rental-model')).toBeVisible({ timeout: 15_000 });

      // Corporate → PO number + cost centre
      await page.locator('#bw-rental-model').click();
      await page.getByRole('button', { name: 'Corporate & employee transport', exact: true }).click();
      await expect(page.locator('#bw-po')).toBeVisible();
      await expect(page.locator('#bw-cc')).toBeVisible();
      await page.locator('#bw-po').fill('PO-2026-0042');
      await page.locator('#bw-cc').fill('ENG-OPS');

      // Monthly subscription → CaaS banner + link
      await page.locator('#bw-rental-model').click();
      await page.getByRole('button', { name: 'Monthly subscription', exact: true }).click();
      await expect(page.getByText('Monthly subscriptions are fulfilled by CaaS plans.')).toBeVisible();
      await expect(page.getByRole('link', { name: 'Manage subscription plans' })).toBeVisible();
      await shot('09-booking-wizard-caas.png');

      // Wedding & events → venue + guest count
      await page.locator('#bw-rental-model').click();
      await page.getByRole('button', { name: 'Wedding & events', exact: true }).click();
      await expect(page.locator('#bw-venue')).toBeVisible();
      await expect(page.locator('#bw-guests')).toBeVisible();
      await page.locator('#bw-venue').fill('HITEX Exhibition Centre');
      await page.locator('#bw-guests').fill('150');
      await shot('10-booking-wizard-dynamic-fields.png');

      // ---------- API proofs: strict gate + recurring dedicated template ----------
      const disabledQuote = await apiPost(request, token, '/quotes', {
        branchId, vehicleCategory: 'Sedan', assetClass: 'car', rentalModel: 'other', tripType: 'custom',
        bookingType: 'one-way', trip: { pickup: 'Hitech City', drop: 'Secunderabad' }, rateUnit: 'day', units: 1,
      });
      expect(disabledQuote.status).toBe(400);
      expect(String(disabledQuote.body?.message || '')).toMatch(/Other services is disabled/);

      const series = await apiPost(request, token, '/recurring-bookings', {
        name: 'Morning Staff Route', frequency: 'weekly', interval: 1, count: 1,
        startAt: new Date(Date.now() + 24 * 3600_000).toISOString(), generateNow: false, branchId,
        template: {
          bookingType: 'one-way', assetClass: 'bus', rentalModel: 'busStaff', tripType: 'staff-route',
          trip: { pickup: 'Miyapur', drop: 'Hitech City', routeName: 'Miyapur – Hitech City morning shift' },
        },
      });
      expect(series.status, JSON.stringify(series.body).slice(0, 400)).toBeLessThan(300);
      expect(series.body).toEqual(expect.objectContaining({
        name: 'Morning Staff Route',
        template: expect.objectContaining({
          rentalModel: 'busStaff', tripType: 'staff-route',
          trip: expect.objectContaining({ routeName: 'Miyapur – Hitech City morning shift' }),
        }),
      }));

      // Demo screenshots folder summary (useful in the test log).
      console.log(`Demo screenshots written to ${SHOT_DIR}`);
    } finally {
      if (tenantId) {
        await apiDelete(request, platform.token, `/superadmin/tenants/${tenantId}`).catch(() => undefined);
      }
    }
  });
});
