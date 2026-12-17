import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { apiDelete, apiGet, apiPatch, apiPost, loginAs } from './helpers';

test.describe.configure({ timeout: 300_000 });

const SHOT_DIR = path.resolve(process.cwd(), 'test-results', 'demo-phase5');

function listOf(body: any): any[] {
  return Array.isArray(body) ? body : body?.data ?? [];
}

async function closeWelcomeGuide(page: Page) {
  const guide = page.getByRole('dialog', { name: 'Welcome Guide' });
  const visible = await guide.waitFor({ state: 'visible', timeout: 4_000 }).then(() => true).catch(() => false);
  if (!visible) return;
  await guide.getByRole('button', { name: 'Close dialog' }).click().catch(() => undefined);
  await guide.waitFor({ state: 'hidden', timeout: 5_000 }).catch(() => undefined);
}

test.describe('Phase 5 — customer contract vault shows real booking data', () => {
  test('contract cards, preview and PDF use the booked vehicle, plate, dates (derived + explicit) and total — never demo placeholders', async ({
    page,
    request,
  }) => {
    fs.mkdirSync(SHOT_DIR, { recursive: true });
    const shot = async (name: string) => {
      await page.screenshot({ path: path.join(SHOT_DIR, name), fullPage: true });
    };

    const platform = await loginAs(request, 'platform');
    const suffix = `${Date.now()}`.slice(-7);
    const businessName = `P5 Contract Rentals ${suffix}`;
    const adminEmail = `e2e.p5contract.${suffix}@example.com`;
    const adminPassword = 'VedaOwner#2026!';
    const customerName = 'Contract Demo Customer';
    const customerEmail = `e2e.p5contract.customer.${suffix}@example.com`;
    const customerPassword = 'ContractDemo#2026!';
    let tenantId = '';

    try {
      // ---------- Temporary workspace with a papered car ----------
      const created = await apiPost(request, platform.token, '/superadmin/tenants', {
        name: businessName,
        adminEmail,
        adminName: 'P5 Contract Owner',
        adminPhone: '9876543210',
        adminPassword,
        planCode: 'starter_single',
      });
      expect(created.status, JSON.stringify(created.body).slice(0, 600)).toBe(201);
      tenantId = String(created.body?.tenant?._id || '');
      const tenant = created.body?.tenant || {};
      const tenantSlug = String(tenant.slug || '');
      expect(tenantId).toBeTruthy();
      expect(tenantSlug).toBeTruthy();
      expect(
        (await apiPatch(request, platform.token, `/superadmin/tenants/${tenantId}/activate-subscription`, { days: 7 })).status,
      ).toBe(200);

      const login = await apiPost(request, undefined, '/auth/login', { email: adminEmail, password: adminPassword });
      expect(login.status, JSON.stringify(login.body).slice(0, 400)).toBe(200);
      const token = String(login.body?.accessToken || '');

      const future = new Date(Date.now() + 2 * 365 * 86400000).toISOString();
      const complete = await apiPost(request, token, '/onboarding/complete', {
        business: { companyName: businessName, city: 'Hyderabad', state: 'Telangana' },
        branch: { name: 'P5 Contract Hub', code: 'P5C-01', city: 'Hyderabad' },
        enabledAssetClasses: ['car'],
        rentalModels: ['selfDrive'],
        offerings: [
          {
            rentalModel: 'selfDrive',
            enabled: true,
            assetClasses: ['car'],
            tripTypes: ['daily', 'local-hourly'],
            defaults: { rateUnit: 'day', minUnits: 1, includedKm: 100, deposit: 2000, driverIncluded: false },
          },
        ],
        vehicles: [
          {
            registrationNumber: 'TS09CONTR1',
            assetClass: 'car',
            model: 'Honda City',
            make: 'Honda',
            fuelType: 'Petrol',
            seats: 5,
            pricePerDay: 2500,
            compliance: {
              rc: { number: 'RC-C1', validTo: future },
              insurance: { number: 'INS-C1', validTo: future },
              puc: { number: 'PUC-C1', validTo: future },
            },
          },
          {
            registrationNumber: 'TS09CONTR2',
            assetClass: 'car',
            model: 'Honda City',
            make: 'Honda',
            fuelType: 'Petrol',
            seats: 5,
            pricePerDay: 2600,
            compliance: {
              rc: { number: 'RC-C2', validTo: future },
              insurance: { number: 'INS-C2', validTo: future },
              puc: { number: 'PUC-C2', validTo: future },
            },
          },
        ],
      });
      expect(complete.status, JSON.stringify(complete.body).slice(0, 500)).toBeLessThan(300);

      const branches = listOf((await apiGet(request, token, '/branches')).body);
      const branchId = String(branches[0]?._id || '');
      expect(branchId).toBeTruthy();

      const vehicles = listOf((await apiGet(request, token, '/vehicles?limit=50')).body);
      const vehicleA = vehicles.find((v: any) => v.registrationNumber === 'TS09CONTR1');
      const vehicleB = vehicles.find((v: any) => v.registrationNumber === 'TS09CONTR2');
      expect(vehicleA?._id, 'onboarded vehicle A exists').toBeTruthy();
      expect(vehicleB?._id, 'onboarded vehicle B exists').toBeTruthy();

      const pkgRes = await apiPost(request, token, '/packages', {
        name: 'Contract Daily Sedan',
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
      expect(pkgRes.status, JSON.stringify(pkgRes.body).slice(0, 400)).toBeLessThan(300);
      const packageId = String(pkgRes.body?._id || '');

      // ---------- Customer + workspace invite activation in the browser ----------
      const custRes = await apiPost(request, token, '/customers', {
        name: customerName,
        phone: '9876507777',
        email: customerEmail,
      });
      expect(custRes.status, JSON.stringify(custRes.body).slice(0, 400)).toBeLessThan(300);
      const customerId = String(custRes.body?._id || custRes.body?.data?._id || '');
      const inviteUrl = String(custRes.body?.portalInviteUrl || '');
      expect(customerId).toBeTruthy();
      expect(inviteUrl).toContain('/accept-invite?token=');

      const invite = new URL(inviteUrl);
      const inviteQuery = invite.searchParams;
      expect(inviteQuery.get('company'), 'invite link carries the workspace slug').toBe(tenantSlug);

      await page.goto(`/accept-invite?${inviteQuery.toString()}`);
      await expect(page.getByRole('heading', { name: 'Activate your account' })).toBeVisible({ timeout: 15_000 });
      await page.locator('#invite-password').fill(customerPassword);
      await page.locator('#invite-confirm').fill(customerPassword);
      await page.getByRole('button', { name: 'Activate account' }).click();
      await expect(page.getByText('Your account is active. You can sign in now.')).toBeVisible({ timeout: 15_000 });

      // The workspace link leaves a company-slug hint for the portal login.
      const hintIdentity = await page.evaluate(() =>
        JSON.parse(localStorage.getItem('wh-customer-identity') || 'null'),
      );
      expect(hintIdentity?.companySlug).toBe(tenantSlug);

      const portalLink = page.getByRole('link', { name: /Sign in to Customer Portal/ });
      await expect(portalLink).toHaveAttribute('href', `/customer/login?company=${tenantSlug}`);
      await portalLink.click();
      await page.waitForURL(/\/customer\/login\?company=/, { timeout: 15_000 });
      await expect(page.getByTestId('portal-workspace-hint')).toContainText(tenantSlug);
      await page.getByRole('button', { name: /email address/i }).click();
      await page.locator('#portal-email').fill(customerEmail);
      await page.locator('#portal-password').fill(customerPassword);
      await page.getByRole('button', { name: /sign in to customer portal/i }).click();
      await page.waitForURL(/\/customer\/dashboard/, { timeout: 25_000 });
      await expect(page.locator('main')).toContainText(customerName, { timeout: 20_000 });
      await closeWelcomeGuide(page);

      // ---------- Two real bookings: one derived end time, one explicit return ----------
      const baseStart = Math.ceil((Date.now() + 3 * 86400000) / 60000) * 60000;
      const scheduledA = new Date(baseStart).toISOString();
      const derivedReturnA = new Date(baseStart + 8 * 3600000).toISOString();
      const scheduledB = new Date(baseStart + 4 * 86400000).toISOString();
      const explicitReturnB = new Date(baseStart + 4 * 86400000 + 30 * 3600000).toISOString();

      const bookingPayload = (
        vehicleId: string,
        trip: Record<string, any>,
        scheduledAt: string,
        estimatedHours: number,
      ) => ({
        branchId,
        customerId,
        vehicleId,
        packageId,
        bookingType: 'one-way',
        assetClass: 'car',
        rentalModel: 'selfDrive',
        tripType: 'daily',
        trip,
        scheduledAt,
        estimatedHours,
        estimatedKm: 100,
        withDriver: false,
      });

      const bookA = await apiPost(
        request,
        token,
        '/bookings',
        bookingPayload(String(vehicleA._id), { pickup: 'Hitech City', drop: 'Secunderabad' }, scheduledA, 8),
      );
      expect(bookA.status, JSON.stringify(bookA.body).slice(0, 500)).toBeLessThan(300);
      const bookingA = bookA.body;
      expect(bookingA?._id, 'booking A created').toBeTruthy();
      expect(bookingA?.trip?.returnAt, 'booking A has no explicit return time').toBeFalsy();

      // Each booking reserves its vehicle, so the second trip uses the second car.
      const bookB = await apiPost(
        request,
        token,
        '/bookings',
        bookingPayload(
          String(vehicleB._id),
          { pickup: 'Banjara Hills', drop: 'Gachibowli', returnAt: explicitReturnB },
          scheduledB,
          10,
        ),
      );
      expect(bookB.status, JSON.stringify(bookB.body).slice(0, 500)).toBeLessThan(300);
      const bookingB = bookB.body;
      expect(bookingB?._id, 'booking B created').toBeTruthy();

      // ---------- Staff contracts projection carries the same real data ----------
      const contractsRes = await apiGet(request, token, '/contracts?limit=25');
      const contractRows = listOf(contractsRes.body);
      const rowA = contractRows.find((row: any) => row.bookingNumber === bookingA.bookingNumber);
      expect(rowA, 'staff contract list contains booking A').toBeTruthy();
      expect(String(rowA.vehicle?.registrationNumber)).toBe('TS09CONTR1');
      expect(String(rowA.vehicle?.model || '')).toContain('Honda');
      expect(Number(rowA.estimatedHours)).toBe(8);
      expect(new Date(rowA.returnAt).toISOString()).toBe(derivedReturnA);
      expect(Number(rowA.pricingSnapshot?.total)).toBeGreaterThan(0);
      expect(String(rowA.trip?.pickup)).toBe('Hitech City');
      const rowB = contractRows.find((row: any) => row.bookingNumber === bookingB.bookingNumber);
      expect(rowB, 'staff contract list contains booking B').toBeTruthy();
      expect(String(rowB.vehicle?.registrationNumber)).toBe('TS09CONTR2');
      expect(new Date(rowB.returnAt).toISOString()).toBe(explicitReturnB);
      expect(Number(rowB.pricingSnapshot?.total)).toBeGreaterThan(0);

      // ---------- Customer contract vault (real data, no placeholders) ----------
      await page.goto('/customer/contracts');
      const main = page.locator('main');
      await expect(main).toContainText(bookingA.bookingNumber, { timeout: 25_000 });
      await expect(main).toContainText(bookingB.bookingNumber);
      await expect(main).toContainText('Honda City');
      await expect(main).toContainText('TS09CONTR1');
      await expect(main).toContainText('TS09CONTR2');
      await expect(main).not.toContainText('Mercedes-Benz E-Class');
      await expect(main).not.toContainText('EX-908-NY');
      await expect(main).not.toContainText('Downtown Terminal');
      await expect(main).not.toContainText('₹24,500');

      const expected = await page.evaluate(
        ({ startA, retA, startB, retB }) => ({
          startA: new Date(startA).toLocaleString(),
          endA: new Date(retA).toLocaleString(),
          startB: new Date(startB).toLocaleString(),
          endB: new Date(retB).toLocaleString(),
        }),
        { startA: scheduledA, retA: derivedReturnA, startB: scheduledB, retB: explicitReturnB },
      );
      const vaultText = await main.innerText();
      expect(vaultText, 'booking A start date').toContain(expected.startA);
      expect(vaultText, 'booking A end date is scheduledAt + estimatedHours').toContain(expected.endA);
      expect(vaultText, 'booking B start date').toContain(expected.startB);
      expect(vaultText, 'booking B end date is the explicit trip.returnAt').toContain(expected.endB);
      await shot('05-customer-contract-vault.png');

      // ---------- Preview details modal for booking A ----------
      const contractCard = (bookingNumber: string) =>
        page
          .locator('main section')
          .filter({ has: page.getByRole('button', { name: /Preview Details/ }) })
          .filter({ hasText: bookingNumber });
      const cardA = contractCard(bookingA.bookingNumber);
      await expect(cardA).toContainText('TS09CONTR1');
      await expect(cardA).not.toContainText('TS09CONTR2');
      const cardB = contractCard(bookingB.bookingNumber);
      await expect(cardB).toContainText('TS09CONTR2');
      await expect(cardB).not.toContainText('TS09CONTR1');
      await cardA.getByRole('button', { name: /Preview Details/ }).click();
      await expect(page.getByText('Customer Contract Preview')).toBeVisible();
      const previewModal = page.locator('div.fixed.inset-0').last();
      await expect(previewModal).toContainText('Assigned Vehicle Particulars');
      await expect(previewModal).toContainText('Honda City');
      await expect(previewModal).toContainText('Plate Registration: TS09CONTR1');
      await expect(previewModal).toContainText('Pickup Terminal: Hitech City');
      await expect(previewModal).not.toContainText('EX-908-NY');
      await expect(previewModal).not.toContainText('Downtown Terminal');
      await shot('06-customer-contract-preview-modal.png');
      await previewModal.getByRole('button', { name: 'Close', exact: true }).click();
      await expect(page.getByText('Customer Contract Preview')).toBeHidden();

      // ---------- Formal PDF document uses the same booking data ----------
      await cardA.getByRole('button', { name: /Download Formal PDF/ }).click();
      const paper = page.locator('#digital-agreement-paper-container');
      await expect(paper).toBeVisible({ timeout: 15_000 });
      const paperText = await paper.innerText();
      expect(paperText).toContain('Honda City');
      expect(paperText).toContain('TS09CONTR1');
      expect(paperText).not.toContain('TS09CONTR2');
      expect(paperText).toContain('Hitech City');
      expect(paperText).not.toContain('Fleet Vehicle');
      expect(paperText, 'PDF end date matches derived return time').toContain(expected.endA);
      await shot('07-customer-contract-pdf-document.png');
      await page.locator('button', { hasText: '✕ Close' }).first().click();
      await expect(paper).toBeHidden();
    } finally {
      if (tenantId) {
        await apiDelete(request, platform.token, `/superadmin/tenants/${tenantId}`).catch(() => undefined);
      }
    }
  });
});
