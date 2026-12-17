import { test, expect, type APIRequestContext } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { apiDelete, apiGet, apiPatch, apiPost, loginAs, randomPhone } from './helpers';

test.describe.configure({ timeout: 300_000 });

const SHOT_DIR = path.resolve(process.cwd(), 'test-results', 'mobile-pwa');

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

/**
 * Phase 11 (mobile/PWA hardening): a real customer books through the portal UI
 * on a self-provisioning temporary workspace (no reliance on demo leftovers).
 * Covers availability load -> form -> server-priced booking creation; payment
 * itself needs the Razorpay gateway, so the spec stops at review-and-pay and
 * verifies the booking exists in the portal + API.
 */
test.describe('Customer portal — book a trip', () => {
  test('customer creates a booking from the portal and sees it in My trips (self-provisioned workspace)', async ({
    page,
    request,
  }) => {
    fs.mkdirSync(SHOT_DIR, { recursive: true });
    page.setDefaultTimeout(20_000);
    const platform = await loginAs(request, 'platform');
    const suffix = `${Date.now()}`.slice(-7);
    const businessName = `P11 Mobile Booking Rentals ${suffix}`;
    const adminEmail = `e2e.p11.booking.${suffix}@example.com`;
    const adminPassword = 'VedaOwner#2026!';
    const customerEmail = `e2e.p11.customer.${suffix}@example.com`;
    const customerPassword = 'MobilePwa#2026!';
    let tenantId = '';
    let companyId = '';
    let cleanupReport: any = null;

    try {
      const created = await apiPost(request, platform.token, '/superadmin/tenants', {
        name: businessName,
        adminEmail,
        adminName: 'P11 Mobile Owner',
        adminPhone: '9876543210',
        adminPassword,
        planCode: 'gold_multi',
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
      const ownerToken = String(ownerLogin.body?.accessToken || '');
      expect(ownerToken).toBeTruthy();
      await apiPost(request, ownerToken, '/onboarding/splash-seen', {});

      const futureExpiry = new Date(Date.now() + 2 * 365 * 86400000).toISOString();
      const complete = await apiPost(request, ownerToken, '/onboarding/complete', {
        business: { companyName: businessName, city: 'Bengaluru', state: 'Karnataka' },
        branch: { name: 'Mobile PWA Hub', code: 'MP-01', city: 'Bengaluru' },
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
            registrationNumber: 'TS09MPCAR1',
            assetClass: 'car',
            model: 'Amaze',
            make: 'Honda',
            fuelType: 'Petrol',
            seats: 5,
            pricePerDay: 2400,
            compliance: {
              rc: { number: 'RC-MP-1', validTo: futureExpiry },
              insurance: { number: 'INS-MP-1', validTo: futureExpiry },
              puc: { number: 'PUC-MP-1', validTo: futureExpiry },
            },
          },
        ],
      });
      expect(complete.status, JSON.stringify(complete.body).slice(0, 700)).toBeLessThan(300);

      const packageRes = await apiPost(request, ownerToken, '/packages', {
        name: 'Self-drive Daily Sedan',
        vehicleCategory: 'Sedan',
        assetClass: 'car',
        rentalModel: 'selfDrive',
        tripType: 'Daily Rental',
        hours: 8,
        km: 100,
        basePrice: 2499,
        extraKmRate: 18,
        extraHourRate: 250,
        driverAllowance: 0,
        driverPerDay: 0,
      });
      expect(packageRes.status, JSON.stringify(packageRes.body).slice(0, 400)).toBe(201);

      const customerRes = await apiPost(request, ownerToken, '/customers', {
        name: 'Mobile PWA Customer',
        phone: randomPhone(),
        email: customerEmail,
      });
      expect(customerRes.status, JSON.stringify(customerRes.body).slice(0, 400)).toBeLessThan(300);
      const customerId = String(customerRes.body?._id || '');
      expect(customerId).toBeTruthy();

      // Issue a one-time portal password, then activate a private password via the API.
      const reset = await apiPost(
        request,
        ownerToken,
        `/customers/${customerId}/portal-access/reset-password`,
        {},
      );
      expect(reset.status, JSON.stringify(reset.body).slice(0, 300)).toBeLessThan(300);
      const tempPassword = String(reset.body?.tempPassword || '');
      expect(tempPassword.length).toBeGreaterThan(6);
      const tempLogin = await apiPost(request, undefined, '/auth/login', {
        email: customerEmail,
        password: tempPassword,
      });
      expect(tempLogin.status, JSON.stringify(tempLogin.body).slice(0, 300)).toBe(200);
      const tempToken = String(tempLogin.body?.accessToken || '');
      expect(tempToken).toBeTruthy();
      const changed = await apiPost(request, tempToken, '/auth/force-change-password', {
        newPassword: customerPassword,
      });
      expect(changed.status, JSON.stringify(changed.body).slice(0, 300)).toBeLessThan(300);

      // ---------- Customer portal UI ----------
      await page.goto('/customer/login', { waitUntil: 'domcontentloaded' });
      await page.getByRole('button', { name: /email address/i }).click();
      await page.locator('#portal-email').fill(customerEmail);
      await page.locator('#portal-password').fill(customerPassword);
      await page.getByRole('button', { name: /sign in to customer portal/i }).click();
      await page.waitForURL(/\/customer\/dashboard/, { timeout: 30_000 });
      await expect(page.locator('main')).toContainText('Mobile PWA Customer', { timeout: 20_000 });
      const welcome = page.getByRole('dialog', { name: 'Welcome Guide' });
      if (await welcome.waitFor({ state: 'visible', timeout: 4_000 }).then(() => true).catch(() => false)) {
        await welcome.getByRole('button', { name: 'Close dialog' }).click().catch(() => undefined);
        await welcome.waitFor({ state: 'hidden', timeout: 5_000 }).catch(() => undefined);
      }
      await expect(page.locator('link[rel="manifest"]')).toHaveAttribute(
        'href',
        '/manifest-customer.webmanifest',
      );
      // Install affordance reacts to the browser's install prompt.
      await page.evaluate(() => {
        const event: any = new Event('beforeinstallprompt', { cancelable: true });
        event.prompt = () => {
          (window as any).__customerInstallPrompt = true;
          return Promise.resolve();
        };
        window.dispatchEvent(event);
      });
      const installButton = page.getByRole('button', { name: 'Install app' });
      await expect(installButton).toBeVisible();
      await installButton.click();
      expect(await page.evaluate(() => (window as any).__customerInstallPrompt)).toBe(true);
      await expect(installButton).toHaveCount(0);

      await page.goto('/customer/book', { waitUntil: 'domcontentloaded' });
      const vehicleSelect = page.locator('#book-vehicle');
      await expect(vehicleSelect).toBeVisible({ timeout: 20_000 });
      await expect(vehicleSelect.locator('option')).not.toHaveCount(0);
      await expect(page.locator('#book-package option')).not.toHaveCount(0);
      // Ensure the self-drive package is selected (availability may auto-select it).
      const packageValue = await page.locator('#book-package').inputValue();
      if (!packageValue) {
        const firstPackage = await page.locator('#book-package option').first().getAttribute('value');
        if (firstPackage) await page.locator('#book-package').selectOption(firstPackage);
      }

      const future = new Date(Date.now() + 45 * 24 * 3600_000);
      await page.locator('#book-date').fill(future.toISOString().slice(0, 10));
      await page.locator('#book-time').fill('10:30');
      await page.locator('#book-pickup').fill('HSR Layout, Bengaluru');
      await page.locator('#book-drop').fill('Kempegowda Airport');
      await page.getByLabel(/privacy notice and booking terms/i).check();

      const heading = page.getByRole('heading', { name: /Booking BK-/i });
      const createResponse = page.waitForResponse(
        (r) => r.url().endsWith('/api/v1/public/booking') && r.request().method() === 'POST',
        { timeout: 30_000 },
      );
      await page.getByRole('button', { name: /Continue to secure checkout/i }).click();
      const createdRes = await createResponse;
      expect(createdRes.status(), JSON.stringify(await createdRes.text()).slice(0, 700)).toBeLessThan(300);
      await expect(heading).toBeVisible({ timeout: 20_000 });
      const bookingNumber = (await heading.innerText()).replace(/^Booking\s+/i, '').trim();
      expect(bookingNumber).toMatch(/^BK-/);

      await page.screenshot({
        path: path.join(SHOT_DIR, '01-customer-mobile-booking.png'),
        fullPage: false,
      });

      const found = await apiGet(
        request,
        ownerToken,
        `/bookings?search=${encodeURIComponent(bookingNumber)}&limit=20`,
      );
      expect(found.status).toBe(200);
      const row = (found.body?.data ?? []).find(
        (item: any) => String(item.bookingNumber) === bookingNumber,
      );
      expect(row, 'created booking is returned by the bookings API').toBeTruthy();
      expect(String(row.customerId)).toBe(customerId);
      expect(String(row.trip?.pickup || '')).toContain('HSR Layout');
      expect(Number(row.pricingSnapshot?.total || 0)).toBeGreaterThan(0);

      await page.goto('/customer/bookings', { waitUntil: 'domcontentloaded' });
      await expect(page.getByRole('heading', { name: /My Trips & Reservations/i })).toBeVisible({
        timeout: 20_000,
      });
      await expect(page.locator('body')).toContainText(/BK-\d+/);
    } finally {
      if (tenantId) {
        cleanupReport = await deleteTenantAndVerify(request, platform.token, tenantId, companyId);
        try {
          fs.mkdirSync(SHOT_DIR, { recursive: true });
          fs.writeFileSync(
            path.join(SHOT_DIR, 'customer-booking-cleanup.json'),
            JSON.stringify(cleanupReport, null, 2),
          );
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
