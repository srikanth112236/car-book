import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { apiDelete, apiGet, apiPatch, apiPost, loginAs } from './helpers';

test.describe.configure({ timeout: 300_000 });

const SHOT_DIR = path.resolve(process.cwd(), 'test-results', 'demo-phase5');

async function pickDate(page: Page, triggerSelector: string, target: Date) {
  await page.locator(triggerSelector).click();
  await page.locator('[aria-label="Select month"]').selectOption(String(target.getMonth()));
  await page.locator('[aria-label="Select year"]').selectOption(String(target.getFullYear()));
  await page
    .locator(
      `[role="dialog"][aria-label="Choose a date"] button[role="gridcell"][aria-label="${target.toDateString()}"]`,
    )
    .click();
}

function listOf(body: any): any[] {
  return Array.isArray(body) ? body : body?.data ?? [];
}

test.describe('Phase 5 — compliance-safe onboarding & booking', () => {
  test('onboarding collects papers, flags unpapered vehicles, and the booking block offers a working “Add vehicle papers” deep link', async ({
    page,
    request,
  }) => {
    fs.mkdirSync(SHOT_DIR, { recursive: true });
    const shot = async (name: string) => {
      await page.screenshot({ path: path.join(SHOT_DIR, name), fullPage: true });
    };

    const platform = await loginAs(request, 'platform');
    const suffix = `${Date.now()}`.slice(-7);
    const businessName = `P5 Papers Rentals ${suffix}`;
    const adminEmail = `e2e.p5papers.${suffix}@example.com`;
    const adminPassword = 'VedaOwner#2026!';
    let tenantId = '';

    try {
      // ---------- Provision + activate a temporary workspace ----------
      const created = await apiPost(request, platform.token, '/superadmin/tenants', {
        name: businessName,
        adminEmail,
        adminName: 'P5 Papers Owner',
        adminPhone: '9876543210',
        adminPassword,
        planCode: 'starter_single',
      });
      expect(created.status, JSON.stringify(created.body).slice(0, 600)).toBe(201);
      tenantId = String(created.body?.tenant?._id || '');
      expect(tenantId).toBeTruthy();
      const activated = await apiPatch(request, platform.token, `/superadmin/tenants/${tenantId}/activate-subscription`, {
        days: 7,
      });
      expect(activated.status).toBe(200);

      // ---------- Onboarding wizard: business → fleet (papers) ----------
      await page.goto('/login');
      await page.locator('#email').fill(adminEmail);
      await page.locator('#password').fill(adminPassword);
      await page.getByRole('button', { name: /sign in/i }).click();
      await page.waitForURL(/\/admin\/get-started/, { timeout: 25_000 });
      await expect(page.getByRole('heading', { name: 'Your business' })).toBeVisible({ timeout: 15_000 });

      await page.locator('#ob-company').fill(businessName);
      await page.locator('#ob-phone').fill('+91 98765 43210');
      await page.locator('#ob-email').fill(`hello.p5papers.${suffix}@example.com`);
      await page.locator('#ob-city').fill('Hyderabad');
      await page.locator('#ob-state').fill('Telangana');
      await page.locator('#ob-branch-name').fill('P5 Papers Hub');
      await page.locator('#ob-branch-code').fill('P5P-01');
      await page.locator('#ob-branch-city').fill('Hyderabad');
      await page.getByRole('button', { name: /^Continue/ }).click();
      await expect(page.getByRole('heading', { name: 'Your fleet' })).toBeVisible();

      // Vehicle 1 — quick-added WITH RC / Insurance / PUC papers.
      await page.getByRole('button', { name: /Add vehicle/ }).click();
      await page.locator('#veh-reg-0').fill('TS09P5CAR1');
      await page.locator('#veh-model-0').fill('Honda City');
      await page.locator('#veh-price-0').fill('2600');
      const papers0 = page.getByTestId('veh-papers-0');
      await papers0.locator('summary').click();
      await expect(papers0.getByText(/cannot be booked until RC, Insurance and PUC/i)).toBeVisible();
      await page.locator('#veh-0-rc-number').fill('RC-P5-001');
      await page.locator('#veh-0-rc-expiry').fill('2029-12-31');
      await page.locator('#veh-0-ins-number').fill('INS-P5-001');
      await page.locator('#veh-0-ins-expiry').fill('2029-12-31');
      await page.locator('#veh-0-puc-number').fill('PUC-P5-001');
      await page.locator('#veh-0-puc-expiry').fill('2029-12-31');

      // Vehicle 2 — intentionally left without papers.
      await page.getByRole('button', { name: /Add vehicle/ }).click();
      await page.locator('#veh-reg-1').fill('TS09P5CAR2');
      await page.locator('#veh-model-1').fill('Maruti Swift');
      await page.locator('#veh-price-1').fill('1800');

      // A half-filled paper row must be rejected inline before leaving the step.
      const papers1 = page.getByTestId('veh-papers-1');
      await papers1.locator('summary').click();
      await page.locator('#veh-1-rc-number').fill('RC-HALF');
      await page.getByRole('button', { name: /^Continue/ }).click();
      await expect(page.getByRole('alert')).toContainText(
        /Enter both the RC \(registration certificate\) number and expiry date for TS09P5CAR2/i,
      );
      await page.locator('#veh-1-rc-number').fill('');
      await shot('01-onboarding-fleet-papers.png');

      await page.getByRole('button', { name: /^Continue/ }).click();
      await expect(page.getByRole('heading', { name: 'What you rent' })).toBeVisible();

      // Step 3 — self-drive rentals only.
      await page.getByRole('button', { name: /Self-drive rentals/ }).click();
      await page.getByRole('button', { name: /^Continue/ }).click();
      await expect(page.getByRole('heading', { name: 'Rental packages' })).toBeVisible();

      // Step 4 — starter packages → step 5 timings → step 6 team → step 7 review.
      await page.getByRole('button', { name: /^Continue/ }).click();
      await expect(page.getByRole('heading', { name: 'Timings & costs' })).toBeVisible();
      await page.getByRole('button', { name: /^Continue/ }).click();
      await expect(page.getByRole('heading', { name: 'Your team', exact: true })).toBeVisible();
      await page.getByRole('button', { name: /^Continue/ }).click();
      await expect(page.getByRole('heading', { name: 'Review & finish' })).toBeVisible();
      await expect(page.getByText('Everything look right?')).toBeVisible({ timeout: 10_000 });
      const reviewText = await page.locator('main').innerText();
      expect(reviewText).toMatch(/1 vehicle\(s\) still missing papers \(RC \/ Insurance \/ PUC\)/i);
      await shot('02-onboarding-review-papers-warning.png');

      await page.getByRole('button', { name: /Finish setup/ }).click();
      const splash = page.getByTestId('workspace-setup-splash');
      await expect(splash).toBeVisible({ timeout: 15_000 });
      const skipSplash = page.getByRole('button', { name: 'Skip animation' });
      await expect(skipSplash).toBeEnabled({ timeout: 8_000 });
      await skipSplash.click();
      await page.waitForURL(/\/admin\/dashboard/, { timeout: 25_000 });

      // ---------- API checks: persisted papers + checklist flag ----------
      const login = await apiPost(request, undefined, '/auth/login', { email: adminEmail, password: adminPassword });
      expect(login.status, JSON.stringify(login.body).slice(0, 400)).toBe(200);
      const token = String(login.body?.accessToken || '');
      expect(token).toBeTruthy();

      const state = await apiGet(request, token, '/onboarding/state');
      expect(state.body?.checklist, JSON.stringify(state.body?.checklist)).toEqual(
        expect.objectContaining({ papersIncomplete: true, vehiclesMissingPapers: 1 }),
      );
      expect(state.body?.counts?.vehiclesMissingPapers).toBe(1);

      const vehiclesRes = await apiGet(request, token, '/vehicles?limit=50');
      const vehicles = listOf(vehiclesRes.body);
      const papered = vehicles.find((v: any) => v.registrationNumber === 'TS09P5CAR1');
      const unpapered = vehicles.find((v: any) => v.registrationNumber === 'TS09P5CAR2');
      expect(papered, 'paper-filled vehicle exists').toBeTruthy();
      expect(unpapered, 'unpapered vehicle exists').toBeTruthy();
      expect(String(papered.compliance?.rc?.number)).toBe('RC-P5-001');
      expect(String(papered.compliance?.insurance?.number)).toBe('INS-P5-001');
      expect(String(papered.compliance?.puc?.number)).toBe('PUC-P5-001');
      expect(unpapered.compliance?.rc).toBeFalsy();

      const branches = listOf((await apiGet(request, token, '/branches')).body);
      const branchId = String(branches[0]?._id || '');
      expect(branchId).toBeTruthy();

      const pkgRes = await apiPost(request, token, '/packages', {
        name: 'P5 Compliance Daily',
        vehicleCategory: 'Sedan',
        assetClass: 'car',
        rentalModel: 'selfDrive',
        tripType: 'Daily Rental',
        hours: 8,
        km: 100,
        basePrice: 2500,
        extraKmRate: 18,
        extraHourRate: 250,
        driverAllowance: 0,
        driverPerDay: 0,
      });
      expect(pkgRes.status, JSON.stringify(pkgRes.body).slice(0, 400)).toBeLessThan(300);
      const packageId = String(pkgRes.body?._id || '');

      const custRes = await apiPost(request, token, '/customers', {
        name: 'P5 Compliance Customer',
        phone: '9876505555',
      });
      expect(custRes.status, JSON.stringify(custRes.body).slice(0, 400)).toBeLessThan(300);
      const customerId = String(custRes.body?._id || custRes.body?.data?._id || '');
      expect(customerId).toBeTruthy();

      const bookingBody = (vehicleId: string) => ({
        branchId,
        customerId,
        vehicleId,
        packageId,
        bookingType: 'one-way',
        assetClass: 'car',
        rentalModel: 'selfDrive',
        tripType: 'daily',
        trip: { pickup: 'Hitech City', drop: 'Secunderabad' },
        scheduledAt: new Date(Math.ceil((Date.now() + 3 * 86400000) / 60000) * 60000).toISOString(),
        estimatedHours: 8,
        estimatedKm: 100,
        withDriver: false,
      });

      // The unpapered vehicle is blocked with named papers + a fix location.
      const blocked = await apiPost(request, token, '/bookings', bookingBody(String(unpapered._id)));
      expect(blocked.status, JSON.stringify(blocked.body).slice(0, 500)).toBe(403);
      expect(blocked.body?.code).toBe('COMPLIANCE_BLOCKED');
      const blockedMsg = String(blocked.body?.message || '');
      expect(blockedMsg).toContain('Asset TS09P5CAR2 is blocked by compliance');
      expect(blockedMsg).toContain('Registration certificate (rc)');
      expect(blockedMsg).toContain('Insurance (insurance)');
      expect(blockedMsg).toContain('Pollution certificate (puc)');
      expect(blockedMsg).toMatch(/Fleet → vehicle → Legal status/);

      // ---------- Booking wizard: blocked booking shows the inline CTA ----------
      await page.goto('/admin/bookings/new');
      await expect(page.getByRole('list', { name: 'Booking steps' })).toBeVisible({ timeout: 15_000 });

      await page.locator('button[aria-label="Customer"]').click();
      await page.locator('input[aria-label="Filter Customer"]').fill('P5 Compliance Customer');
      await page
        .locator('[role="listbox"][aria-label="Customer"] [role="option"] button')
        .filter({ hasText: 'P5 Compliance Customer' })
        .first()
        .click();
      await page.getByRole('button', { name: 'Continue', exact: true }).click();

      await expect(page.locator('#bw-pickup')).toBeVisible();
      await page.locator('#bw-pickup').fill('Hitech City');
      await page.locator('#bw-drop').fill('Secunderabad');
      const tripDate = new Date();
      tripDate.setDate(tripDate.getDate() + 3);
      tripDate.setHours(10, 0, 0, 0);
      await pickDate(page, '#bw-when', tripDate);
      await page.getByRole('button', { name: 'Continue', exact: true }).click();

      await expect(page.getByRole('button', { name: 'Show all fleet' })).toBeVisible({ timeout: 15_000 });
      await page.getByRole('button', { name: 'Show all fleet' }).click();
      await page.locator('button[aria-label="Vehicle"]').click();
      await page.locator('input[aria-label="Filter Vehicle"]').fill('TS09P5CAR2');
      await page
        .locator('[role="listbox"][aria-label="Vehicle"] [role="option"] button')
        .filter({ hasText: 'TS09P5CAR2' })
        .first()
        .click();
      // Select the Sedan daily package so pricing has a server-owned plan.
      const pkgButton = page
        .locator('button[aria-pressed]')
        .filter({ hasText: 'P5 Compliance Daily' })
        .first();
      await expect(pkgButton).toBeVisible({ timeout: 15_000 });
      await pkgButton.click();
      await page.getByRole('button', { name: 'Continue', exact: true }).click();

      // Pricing step: press Calculate price until the server price is ready.
      const serverPrice = page.getByText(/Server price/i).first();
      const continueBtn = page.getByRole('button', { name: 'Continue', exact: true });
      for (let attempt = 0; attempt < 5; attempt += 1) {
        await page.waitForTimeout(500);
        const ready =
          (await serverPrice.isVisible().catch(() => false)) &&
          (await continueBtn.isEnabled().catch(() => false));
        if (ready) break;
        const calc = page.getByRole('button', { name: /Calculate price|Recalculate/i }).first();
        if ((await calc.count()) && (await calc.isEnabled().catch(() => false))) {
          await calc.click();
          await page.waitForTimeout(900);
        }
      }
      await expect(serverPrice).toBeVisible({ timeout: 25_000 });
      await expect(continueBtn).toBeEnabled({ timeout: 15_000 });
      await continueBtn.click();
      await expect(page.getByRole('button', { name: 'Continue', exact: true })).toBeEnabled({ timeout: 15_000 });
      await page.getByRole('button', { name: 'Continue', exact: true }).click();

      const blockedWait = page.waitForResponse(
        (r) => r.url().endsWith('/api/v1/bookings') && r.request().method() === 'POST',
        { timeout: 25_000 },
      );
      await page.getByRole('button', { name: 'Confirm booking', exact: true }).click();
      const blockedRes = await blockedWait;
      expect(blockedRes.status()).toBe(403);

      const alert = page.getByTestId('compliance-block-alert');
      await expect(alert).toBeVisible({ timeout: 10_000 });
      await expect(alert).toContainText('This vehicle can’t be booked until its papers are added');
      await expect(alert).toContainText('Asset TS09P5CAR2 is blocked by compliance');
      const cta = alert.getByRole('link', { name: /Add vehicle papers/ });
      await expect(cta).toHaveAttribute(
        'href',
        new RegExp(`/admin/vehicles/${String(unpapered._id)}\\?tab=compliance$`),
      );
      await shot('03-booking-wizard-compliance-cta.png');

      // ---------- CTA deep-links to the vehicle's Legal status tab ----------
      await cta.click();
      await page.waitForURL(new RegExp(`/admin/vehicles/${String(unpapered._id)}\\?tab=compliance`), {
        timeout: 15_000,
      });
      await expect(page.getByRole('tab', { name: 'Legal status' })).toHaveAttribute('aria-selected', 'true');
      await expect(page.getByText('Add / renew document')).toBeVisible({ timeout: 15_000 });
      await expect(page.getByText('Dispatch blocked').first()).toBeVisible({ timeout: 15_000 });

      // ---------- Add RC, Insurance and PUC through the Legal status panel ----------
      const pickDocType = async (label: string) => {
        await page.locator('button[aria-haspopup="listbox"]').first().click();
        await page
          .locator('[role="listbox"] button')
          .filter({ hasText: new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) })
          .first()
          .click();
      };
      const savePaper = async (number: string) => {
        await page.getByPlaceholder('Document / policy number').fill(number);
        await page.locator('input[type="date"]').fill('2029-12-31');
        const saved = page.waitForResponse(
          (r) => r.url().includes(`/vehicles/${String(unpapered._id)}/compliance`) && r.request().method() === 'POST',
          { timeout: 15_000 },
        );
        await page.getByRole('button', { name: 'Save document' }).click();
        const res = await saved;
        expect(res.status(), await res.text().catch(() => '')).toBeLessThan(300);
        await page.waitForTimeout(500);
      };

      // Default document type is required[0] = rc (car class).
      await expect(page.getByText('Registration certificate (RC)').first()).toBeVisible({ timeout: 10_000 });
      await savePaper('RC-P5-UI-1');
      await pickDocType('Insurance');
      await savePaper('INS-P5-UI-1');
      await pickDocType('PUC certificate');
      await savePaper('PUC-P5-UI-1');
      await expect(page.getByText('Compliant').first()).toBeVisible({ timeout: 15_000 });
      await shot('04-vehicle-legal-status-compliant.png');

      // ---------- Papers are now on file; onboarding flag clears; booking succeeds ----------
      const vehiclesAfter = listOf((await apiGet(request, token, '/vehicles?limit=50')).body);
      const fixed = vehiclesAfter.find((v: any) => v.registrationNumber === 'TS09P5CAR2');
      expect(String(fixed.compliance?.rc?.number)).toBe('RC-P5-UI-1');
      expect(String(fixed.compliance?.insurance?.number)).toBe('INS-P5-UI-1');
      expect(String(fixed.compliance?.puc?.number)).toBe('PUC-P5-UI-1');

      const stateAfter = await apiGet(request, token, '/onboarding/state');
      expect(stateAfter.body?.checklist?.papersIncomplete).toBe(false);
      expect(stateAfter.body?.checklist?.vehiclesMissingPapers).toBe(0);

      const okBooking = await apiPost(request, token, '/bookings', bookingBody(String(unpapered._id)));
      expect(okBooking.status, JSON.stringify(okBooking.body).slice(0, 500)).toBeLessThan(300);
      expect(String(okBooking.body?.bookingNumber || '')).toMatch(/^BK-/);
      expect(String(okBooking.body?.pricingSnapshot?.total || 0)).not.toBe('0');
    } finally {
      if (tenantId) {
        await apiDelete(request, platform.token, `/superadmin/tenants/${tenantId}`).catch(() => undefined);
      }
    }
  });
});
