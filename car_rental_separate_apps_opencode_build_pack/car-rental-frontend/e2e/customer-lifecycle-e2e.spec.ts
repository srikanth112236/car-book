import { test, expect, type APIRequestContext, type Browser, type Page } from '@playwright/test';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { API_BASE, apiDelete, apiGet, apiPatch, apiPost, loginAs, randomPhone } from './helpers';

test.describe.configure({ timeout: 480_000 });

const SHOT_DIR = path.resolve(process.cwd(), 'test-results', 'customer-lifecycle');
const SIGNATURE_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

function listOf(body: any): any[] {
  return Array.isArray(body) ? body : body?.data ?? [];
}
function dataOf(body: any): any {
  return body?.data ?? body;
}
function round2(value: number): number {
  return Math.round(value * 100) / 100;
}
function inr(amount: number): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(amount);
}

function envValue(key: string): string {
  if (process.env[key]) return String(process.env[key]);
  try {
    const envPath = path.resolve(process.cwd(), '..', 'car-rental-backend', '.env');
    const line = fs
      .readFileSync(envPath, 'utf8')
      .split(/\r?\n/)
      .find((row) => row.trim().startsWith(`${key}=`));
    return line ? line.slice(line.indexOf('=') + 1).trim() : '';
  } catch {
    return '';
  }
}

async function newBrowserPage(browser: Browser) {
  const context = await browser.newContext({
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:5174',
    viewport: { width: 1440, height: 900 },
    ignoreHTTPSErrors: true,
  });
  context.setDefaultTimeout(20_000);
  return { context, page: await context.newPage() };
}

async function closeWelcomeGuide(page: Page) {
  const guide = page.getByRole('dialog', { name: 'Welcome Guide' });
  const visible = await guide
    .waitFor({ state: 'visible', timeout: 4_000 })
    .then(() => true)
    .catch(() => false);
  if (!visible) return;
  await guide.getByRole('button', { name: 'Close dialog' }).click().catch(() => undefined);
  await guide.waitFor({ state: 'hidden', timeout: 5_000 }).catch(() => undefined);
}

type Brand = {
  name: string;
  adminEmail: string;
  adminPassword: string;
  tenantId: string;
  companyId: string;
  slug: string;
  ownerToken: string;
};

async function createTempTenant(
  request: APIRequestContext,
  platformToken: string,
  input: { suffix: string; tag: string; planCode?: string },
): Promise<Brand> {
  const name = `P6 ${input.tag} Rentals ${input.suffix}`;
  const adminEmail = `e2e.p6.${input.tag.toLowerCase()}.${input.suffix}@example.com`;
  const adminPassword = 'VedaOwner#2026!';
  const created = await apiPost(request, platformToken, '/superadmin/tenants', {
    name,
    adminEmail,
    adminName: `P6 ${input.tag} Owner`,
    adminPhone: '9876543210',
    adminPassword,
    // gold_multi includes dispatchDriverDuty + onlinePayments, which the
    // lifecycle checks exercise; the starter plan lacks those features.
    planCode: input.planCode ?? 'gold_multi',
  });
  expect(created.status, JSON.stringify(created.body).slice(0, 600)).toBe(201);
  const tenant = created.body?.tenant || {};
  const tenantId = String(tenant._id || '');
  const companyId = String(tenant.companyId || created.body?.adminUser?.companyId || '');
  const slug = String(tenant.slug || '');
  expect(tenantId, 'tenant id').toBeTruthy();
  expect(companyId, 'tenant companyId').toBeTruthy();
  expect(slug, 'tenant slug').toBeTruthy();
  const activated = await apiPatch(request, platformToken, `/superadmin/tenants/${tenantId}/activate-subscription`, {
    days: 7,
  });
  expect(activated.status).toBe(200);
  const login = await apiPost(request, undefined, '/auth/login', { email: adminEmail, password: adminPassword });
  expect(login.status, JSON.stringify(login.body).slice(0, 400)).toBe(200);
  const ownerToken = String(login.body?.accessToken || '');
  expect(ownerToken).toBeTruthy();
  return { name, adminEmail, adminPassword, tenantId, companyId, slug, ownerToken };
}

/** Delete the temporary tenant and verify it is gone from the platform tenant list. */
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

function writeCleanupReport(name: string, report: any) {
  try {
    fs.mkdirSync(SHOT_DIR, { recursive: true });
    fs.writeFileSync(path.join(SHOT_DIR, `cleanup-${name}.json`), JSON.stringify(report, null, 2));
  } catch {
    /* evidence is best-effort */
  }
}

test.describe('Phase 6 — Customer lifecycle end-to-end', () => {
  test('portal access → forced first-login password change → chauffeur e-sign (customer, staff, driver) → KYC/QR handover → partial payment & Partially Paid invoice → receipts → return gate → settled invoice → admin + portal visibility (self-drive variant included)', async ({
    browser,
    page,
    request,
  }) => {
    fs.mkdirSync(SHOT_DIR, { recursive: true });
    page.setDefaultTimeout(20_000);
    const shot = async (target: Page, name: string) => {
      await target.screenshot({ path: path.join(SHOT_DIR, name), fullPage: true }).catch(() => undefined);
    };

    const platform = await loginAs(request, 'platform');
    const suffix = `${Date.now()}`.slice(-7);
    const customerEmail = `e2e.p6.lifecycle.customer.${suffix}@example.com`;
    const customerPassword = 'Lifecycle#2026!';
    const staffEmail = `e2e.p6.lifecycle.staff.${suffix}@example.com`;
    const staffPassword = 'LifecycleStaff#2026!';
    const driverEmail = `e2e.p6.lifecycle.driver.${suffix}@example.com`;
    const driverPassword = 'LifecycleDriver#2026!';

    let brand: Brand | null = null;
    let custCtx: any = null;
    let cleanupReport: any = null;

    try {
      // ---------- Setup: temporary tenant, catalogue, people ----------
      brand = await createTempTenant(request, platform.token, { suffix, tag: 'Lifecycle' });
      const owner = brand.ownerToken;
      // Mark the first-run splash as seen so the UI login lands straight on the dashboard.
      await apiPost(request, owner, '/onboarding/splash-seen', {});
      const future = new Date(Date.now() + 2 * 365 * 86400000).toISOString();
      const complete = await apiPost(request, owner, '/onboarding/complete', {
        business: { companyName: brand.name, city: 'Hyderabad', state: 'Telangana' },
        branch: { name: 'Lifecycle Hub', code: 'LC-01', city: 'Hyderabad' },
        enabledAssetClasses: ['car'],
        rentalModels: ['selfDrive', 'chauffeur'],
        offerings: [
          {
            rentalModel: 'selfDrive', enabled: true, assetClasses: ['car'], tripTypes: ['local-hourly', 'daily'],
            defaults: { rateUnit: 'day', minUnits: 1, includedKm: 100, deposit: 2000, driverIncluded: false },
          },
          {
            rentalModel: 'chauffeur', enabled: true, assetClasses: ['car'], tripTypes: ['local-hourly', 'daily'],
            defaults: { rateUnit: 'day', minUnits: 1, includedKm: 100, deposit: 2000, driverIncluded: true, driverPerDay: 700 },
          },
        ],
        vehicles: [
          {
            registrationNumber: 'TS09P6CH1', assetClass: 'car', model: 'Etios', make: 'Toyota',
            fuelType: 'Diesel', seats: 4, pricePerDay: 2800,
            compliance: {
              rc: { number: 'RC-P6-1', validTo: future },
              insurance: { number: 'INS-P6-1', validTo: future },
              puc: { number: 'PUC-P6-1', validTo: future },
            },
          },
          {
            registrationNumber: 'TS09P6SD1', assetClass: 'car', model: 'Amaze', make: 'Honda',
            fuelType: 'Petrol', seats: 5, pricePerDay: 2400,
            compliance: {
              rc: { number: 'RC-P6-2', validTo: future },
              insurance: { number: 'INS-P6-2', validTo: future },
              puc: { number: 'PUC-P6-2', validTo: future },
            },
          },
        ],
      });
      expect(complete.status, JSON.stringify(complete.body).slice(0, 500)).toBeLessThan(300);

      const branchId = String(listOf((await apiGet(request, owner, '/branches')).body)[0]?._id || '');
      expect(branchId).toBeTruthy();
      const vehicles = listOf((await apiGet(request, owner, '/vehicles?limit=50')).body);
      const vehicleCh = vehicles.find((v: any) => v.registrationNumber === 'TS09P6CH1');
      const vehicleSD = vehicles.find((v: any) => v.registrationNumber === 'TS09P6SD1');
      expect(vehicleCh?._id, 'chauffeur vehicle').toBeTruthy();
      expect(vehicleSD?._id, 'self-drive vehicle').toBeTruthy();

      const pkgCh = await apiPost(request, owner, '/packages', {
        name: 'Chauffeur Daily Sedan', vehicleCategory: 'Sedan', assetClass: 'car', rentalModel: 'chauffeur',
        tripType: 'Daily Rental', hours: 8, km: 100, basePrice: 2999, extraKmRate: 20, extraHourRate: 300,
        driverAllowance: 500, driverPerDay: 700,
      });
      expect(pkgCh.status, JSON.stringify(pkgCh.body).slice(0, 400)).toBeLessThan(300);
      const pkgSD = await apiPost(request, owner, '/packages', {
        name: 'Self-drive Daily Sedan', vehicleCategory: 'Sedan', assetClass: 'car', rentalModel: 'selfDrive',
        tripType: 'Daily Rental', hours: 8, km: 100, basePrice: 2499, extraKmRate: 18, extraHourRate: 250,
        driverAllowance: 0, driverPerDay: 0,
      });
      expect(pkgSD.status, JSON.stringify(pkgSD.body).slice(0, 400)).toBeLessThan(300);

      // Customer (login auto-provisioned with an invite)
      const custRes = await apiPost(request, owner, '/customers', {
        name: 'Lifecycle Customer',
        phone: randomPhone(),
        email: customerEmail,
      });
      expect(custRes.status, JSON.stringify(custRes.body).slice(0, 400)).toBeLessThan(300);
      const customerId = String(custRes.body?._id || '');
      expect(customerId).toBeTruthy();

      // 6.1 helpful duplicate conflict when a staff login is attempted for the portal email
      const roles = listOf((await apiGet(request, owner, '/roles')).body);
      const branchManagerRole =
        roles.find((r: any) => String(r.name || '').toLowerCase() === 'branch manager') ||
        roles.find((r: any) => /manager/i.test(String(r.name || '')));
      expect(branchManagerRole?._id, 'Branch Manager role').toBeTruthy();
      const dupUser = await apiPost(request, owner, '/users', {
        name: 'Duplicate Portal User',
        email: customerEmail,
        phone: '9876500001',
        password: staffPassword,
        roleIds: [String(branchManagerRole._id)],
        allBranches: true,
      });
      expect(dupUser.status).toBe(409);
      expect(dupUser.body?.code).toBe('PORTAL_USER_EXISTS');
      expect(String(dupUser.body?.message || '')).toMatch(/Portal access card/i);
      expect(dupUser.body?.conflicts).toEqual(
        expect.objectContaining({ existingRole: 'CUSTOMER', existingUserId: expect.any(String) }),
      );

      // Independent approver (maker-checker) for inspections/KYC
      const staffRes = await apiPost(request, owner, '/users', {
        name: 'Lifecycle Approver',
        email: staffEmail,
        phone: '9876500002',
        password: staffPassword,
        roleIds: [String(branchManagerRole._id)],
        allBranches: true,
      });
      expect(staffRes.status, JSON.stringify(staffRes.body).slice(0, 400)).toBe(201);
      const staffInviteToken = String(staffRes.body?.inviteToken || '');
      expect(staffInviteToken).toMatch(/^[a-f0-9]{64}$/i);
      const staffAccept = await apiPost(request, undefined, '/auth/accept-invite', {
        token: staffInviteToken,
        newPassword: staffPassword,
      });
      expect(staffAccept.status).toBe(200);
      const staffLogin = await apiPost(request, undefined, '/auth/login', { email: staffEmail, password: staffPassword });
      expect(staffLogin.status).toBe(200);
      const staffToken = String(staffLogin.body?.accessToken || '');
      expect(staffToken).toBeTruthy();

      // Chauffeur with a first-login temporary password
      const driverRes = await apiPost(request, owner, '/drivers', {
        name: 'Lifecycle Driver',
        phone: '9876500003',
        email: driverEmail,
        branchId,
        licenseNumber: 'DL-P6-0001',
        licenseType: 'LMV',
        licenseClass: 'LMV',
        licenseExpiry: '2033-01-01',
        assetClasses: ['car'],
        status: 'Available',
      });
      expect(driverRes.status, JSON.stringify(driverRes.body).slice(0, 400)).toBe(201);
      const driverId = String(driverRes.body?.driver?._id || '');
      const driverTempPassword = String(driverRes.body?.credentials?.temporaryPassword || '');
      expect(driverId && driverTempPassword).toBeTruthy();
      const driverTempLogin = await apiPost(request, undefined, '/auth/login', {
        email: driverEmail,
        password: driverTempPassword,
      });
      expect(driverTempLogin.status, JSON.stringify(driverTempLogin.body).slice(0, 300)).toBe(200);
      const driverTempToken = String(driverTempLogin.body?.accessToken || '');
      const driverChange = await apiPost(request, driverTempToken, '/auth/force-change-password', {
        newPassword: driverPassword,
      });
      expect(driverChange.status).toBe(200);
      const driverLogin = await apiPost(request, undefined, '/auth/login', { email: driverEmail, password: driverPassword });
      expect(driverLogin.status).toBe(200);
      const driverToken = String(driverLogin.body?.accessToken || '');
      expect(driverToken).toBeTruthy();

      // ---------- Bookings + early invoice ----------
      const baseStart = Math.ceil((Date.now() + 3 * 86400000) / 60000) * 60000;
      const scheduledCh = new Date(baseStart).toISOString();
      const scheduledSD = new Date(baseStart + 2 * 86400000).toISOString();

      const bookCh = await apiPost(request, owner, '/bookings', {
        branchId,
        customerId,
        vehicleId: String(vehicleCh._id),
        packageId: String(pkgCh.body?._id),
        bookingType: 'one-way',
        assetClass: 'car',
        rentalModel: 'chauffeur',
        tripType: 'daily',
        trip: { pickup: 'Hitech City', drop: 'Secunderabad' },
        scheduledAt: scheduledCh,
        estimatedHours: 8,
        estimatedKm: 90,
        withDriver: true,
      });
      expect(bookCh.status, JSON.stringify(bookCh.body).slice(0, 500)).toBeLessThan(300);
      const bookingCh = bookCh.body;
      const bookingId = String(bookingCh?._id || '');
      const bookingNumber = String(bookingCh?.bookingNumber || '');
      const total = round2(Number(bookingCh?.pricingSnapshot?.total || 0));
      expect(bookingId && bookingNumber && total > 0, 'chauffeur booking with server total').toBeTruthy();

      const invRes = await apiPost(request, owner, `/invoices/from-booking/${bookingId}`, {});
      expect(invRes.status, JSON.stringify(invRes.body).slice(0, 400)).toBeLessThan(300);
      const invoice = invRes.body;
      const invoiceId = String(invoice?._id || '');
      const invoiceNumber = String(invoice?.invoiceNumber || '');
      expect(invoiceNumber).toBeTruthy();
      expect(invoice?.status).toBe('Issued');
      expect(Number(invoice?.total)).toBeCloseTo(total, 2);
      expect(Number(invoice?.paid)).toBe(0);

      const bookSD = await apiPost(request, owner, '/bookings', {
        branchId,
        customerId,
        vehicleId: String(vehicleSD._id),
        packageId: String(pkgSD.body?._id),
        bookingType: 'one-way',
        assetClass: 'car',
        rentalModel: 'selfDrive',
        tripType: 'daily',
        trip: { pickup: 'Banjara Hills', drop: 'Gachibowli' },
        scheduledAt: scheduledSD,
        estimatedHours: 8,
        estimatedKm: 100,
        withDriver: false,
      });
      expect(bookSD.status, JSON.stringify(bookSD.body).slice(0, 500)).toBeLessThan(300);
      const bookingSD = bookSD.body;

      // ---------- 6.1 Admin UI: customer "Portal access" card ----------
      await page.goto('/login');
      await page.locator('#email').fill(brand.adminEmail);
      await page.locator('#password').fill(brand.adminPassword);
      await page.getByRole('button', { name: /sign in/i }).click();
      await page.waitForURL(/\/admin\/dashboard/, { timeout: 30_000 });
      await page.goto(`/admin/customers/${customerId}`);
      await expect(page.locator('main')).toContainText('Lifecycle Customer', { timeout: 20_000 });
      await page.getByRole('tab', { name: 'Portal access' }).click();
      await expect(page.getByTestId('customer-portal-access')).toBeVisible({ timeout: 15_000 });
      const status = page.getByTestId('portal-access-status');
      await expect(status).toContainText(/Invite sent/i, { timeout: 15_000 });
      await expect(page.getByTestId('portal-access-email')).toContainText(customerEmail);

      // Reset temporary password → shown once
      const resetWait = page.waitForResponse(
        (r) => r.url().includes('/portal-access/reset-password') && r.request().method() === 'POST',
        { timeout: 15_000 },
      );
      await page.getByTestId('portal-reset-password').click();
      expect((await resetWait).status()).toBeLessThan(300);
      await expect(page.getByTestId('portal-temp-password-block')).toBeVisible({ timeout: 15_000 });
      const tempPassword = await page.getByTestId('portal-temp-password').inputValue();
      expect(tempPassword.length).toBeGreaterThan(6);
      await expect(status).toContainText(/Temporary password issued/i);

      // Resend invite → fresh activation link for this workspace
      const inviteWait = page.waitForResponse(
        (r) => r.url().includes('/portal-access/resend-invite') && r.request().method() === 'POST',
        { timeout: 15_000 },
      );
      await page.getByTestId('portal-resend-invite').click();
      expect((await inviteWait).status()).toBeLessThan(300);
      const inviteUrl = await page.getByTestId('portal-invite-url').inputValue();
      expect(inviteUrl).toContain('/accept-invite?token=');
      expect(new URL(inviteUrl).searchParams.get('company')).toBe(brand.slug);
      await expect(status).toContainText(/Invite sent/i);
      await shot(page, '01-admin-portal-access-card.png');

      // ---------- 6.1 Customer portal: temporary password → forced change → sign in ----------
      const cust = await newBrowserPage(browser);
      custCtx = cust.context;
      const custPage = cust.page;
      await custPage.goto('/customer/login');
      await custPage.getByRole('button', { name: /email address/i }).click();
      await custPage.locator('#portal-email').fill(customerEmail);
      await custPage.locator('#portal-password').fill(tempPassword);
      await custPage.getByRole('button', { name: /sign in to customer portal/i }).click();

      // First login is intercepted by the forced password change screen.
      await expect(custPage.locator('#new-password')).toBeVisible({ timeout: 20_000 });
      await custPage.locator('#new-password').fill(customerPassword);
      await custPage.locator('#confirm-password').fill(customerPassword);
      await custPage.getByRole('button', { name: /Save New Password/ }).click();
      // The form hands back to the portal login with a success notice.
      await expect(custPage.locator('#portal-password')).toBeVisible({ timeout: 20_000 });
      if ((await custPage.locator('#portal-email').count()) === 0) {
        await custPage.getByRole('button', { name: /email address/i }).click();
      }
      if (!(await custPage.locator('#portal-email').inputValue().catch(() => ''))) {
        await custPage.locator('#portal-email').fill(customerEmail);
      }
      await custPage.locator('#portal-password').fill(customerPassword);
      await shot(custPage, '02-portal-password-changed-signin.png');
      await custPage.getByRole('button', { name: /sign in to customer portal/i }).click();
      await custPage.waitForURL(/\/customer\/dashboard/, { timeout: 25_000 });
      await expect(custPage.locator('main')).toContainText('Lifecycle Customer', { timeout: 20_000 });
      await closeWelcomeGuide(custPage);

      const custLogin = await apiPost(request, undefined, '/auth/login', {
        email: customerEmail,
        password: customerPassword,
      });
      expect(custLogin.status, JSON.stringify(custLogin.body).slice(0, 300)).toBe(200);
      const customerToken = String(custLogin.body?.accessToken || '');
      expect(customerToken).toBeTruthy();

      const accessAfterLogin = await apiGet(request, owner, `/customers/${customerId}/portal-access`);
      expect(accessAfterLogin.body?.status, JSON.stringify(accessAfterLogin.body).slice(0, 300)).toBe('active');
      expect(accessAfterLogin.body?.lastLoginAt).toBeTruthy();

      // ---------- 6.3 Customer signs the contract in the portal UI ----------
      await custPage.goto(`/customer/esign/${bookingId}`);
      await expect(custPage.getByText(/Digital Rental Agreement Sign-off/i).first()).toBeVisible({ timeout: 20_000 });
      await expect(custPage.locator('main')).toContainText('Toyota Etios');
      await expect(custPage.locator('main')).toContainText('TS09P6CH1');
      await custPage.locator('input[type="checkbox"]').first().check();
      const canvas = custPage.locator('canvas').first();
      await expect(canvas).toBeVisible();
      await canvas.scrollIntoViewIfNeeded();
      await custPage.waitForTimeout(250);
      const box = await canvas.boundingBox();
      expect(box, 'signature canvas bounding box').toBeTruthy();
      // Draw inside the visible part of the canvas (viewport coordinates).
      const cx = box!.x + box!.width / 2;
      const cy = box!.y + box!.height / 2;
      await custPage.mouse.move(cx - 130, cy + 20);
      await custPage.mouse.down();
      await custPage.waitForTimeout(200);
      await custPage.mouse.move(cx - 60, cy - 30, { steps: 10 });
      await custPage.mouse.move(cx + 20, cy + 35, { steps: 10 });
      await custPage.mouse.move(cx + 110, cy - 25, { steps: 10 });
      await custPage.mouse.up();
      await custPage.waitForTimeout(250);
      // Sanity: the canvas now holds drawn pixels before submitting.
      const inked = await canvas.evaluate((el: HTMLCanvasElement) => {
        const ctx = el.getContext('2d');
        if (!ctx) return 0;
        const data = ctx.getImageData(0, 0, el.width, el.height).data;
        let count = 0;
        for (let i = 3; i < data.length; i += 4) if (data[i] !== 0) count += 1;
        return count;
      });
      expect(inked, 'signature strokes landed on the canvas').toBeGreaterThan(0);
      await custPage.getByRole('button', { name: /Agree & Complete Sign-off/ }).click();

      const esignPaper = custPage.locator('#digital-agreement-paper-container');
      await expect(esignPaper).toBeVisible({ timeout: 20_000 });
      await expect(esignPaper).toContainText('Toyota Etios');
      await expect(esignPaper).toContainText('TS09P6CH1');
      await shot(custPage, '03-customer-esign-executed-document.png');
      await custPage.locator('button', { hasText: '✕ Close' }).first().click();
      await expect(esignPaper).toBeHidden();
      await expect(custPage.getByText(/Digital Contract Successfully Executed & Persisted/i).first()).toBeVisible({
        timeout: 15_000,
      });

      const contractFor = async (number: string) => {
        const rows = listOf((await apiGet(request, owner, `/contracts?search=${encodeURIComponent(number)}`)).body);
        return rows.find((row: any) => row.bookingNumber === number);
      };

      // Staff contract store: customer signed → partially signed + archive verifies.
      let row = await contractFor(bookingNumber);
      expect(row, 'contract row for chauffeur booking').toBeTruthy();
      expect(row.stage).toBe('partially_signed');
      expect(row.signatures).toEqual({ customer: true, driver: false, staff: false });
      const archiveAfterCustomer = await apiGet(request, owner, `/bookings/${bookingId}/contract/archive`);
      expect(String(archiveAfterCustomer.body?.latest?.downloadUrl || '')).toBeTruthy();
      const verifyAfterCustomer = await apiGet(request, owner, `/bookings/${bookingId}/contract/archive/verify`);
      expect(verifyAfterCustomer.body?.ok).toBe(true);

      // Driver cannot sign a booking that is not assigned to them.
      const driverEarly = await apiPost(request, driverToken, `/bookings/${bookingId}/contract/sign`, {
        signatureDataUrl: SIGNATURE_PNG,
      });
      expect(driverEarly.status).toBe(403);

      // Staff signs → chauffeur contract still needs the driver.
      const staffSign = await apiPost(request, owner, `/bookings/${bookingId}/contract/sign`, {
        signatureDataUrl: SIGNATURE_PNG,
      });
      expect(staffSign.status, JSON.stringify(staffSign.body).slice(0, 400)).toBeLessThan(300);
      row = await contractFor(bookingNumber);
      expect(row.stage, 'chauffeur contract waits for the assigned driver').toBe('partially_signed');
      expect(row.signatures).toEqual({ customer: true, driver: false, staff: true });

      // ---------- KYC handover (customer submits, second staff approves) ----------
      const kycSubmit = await apiPost(request, customerToken, '/portal/handover', {
        bookingId,
        type: 'kyc',
        kycData: {
          panNumber: 'ABCDE1234F',
          aadhaarNumber: '123456789012',
          panFrontUrl: '/uploads/kyc/pan-front.png',
          aadhaarFrontUrl: '/uploads/kyc/aadhaar-front.png',
          customerPhotoUrl: '/uploads/kyc/customer-photo.png',
        },
        handoverData: { fuelLevelPct: 85, odometerKm: 100, exteriorOk: true, documentsOk: true },
      });
      expect(kycSubmit.status, JSON.stringify(kycSubmit.body).slice(0, 400)).toBeLessThan(300);
      const kycInspectionId = String(kycSubmit.body?.inspection?._id || '');
      expect(kycInspectionId).toBeTruthy();
      const kycApprove = await apiPost(request, staffToken, `/inspections/${kycInspectionId}/approve`, {});
      expect(kycApprove.status, JSON.stringify(kycApprove.body).slice(0, 400)).toBeLessThan(300);
      let bookingNow = dataOf((await apiGet(request, owner, `/bookings/${bookingId}`)).body);
      expect(bookingNow.kycDocuments?.status).toBe('verified');

      // ---------- Assign chauffeur → driver signs → fully signed ----------
      const assign = await apiPatch(request, owner, `/bookings/${bookingId}/assign`, { driverId });
      expect(assign.status, JSON.stringify(assign.body).slice(0, 400)).toBeLessThan(300);
      bookingNow = dataOf((await apiGet(request, owner, `/bookings/${bookingId}`)).body);
      expect(bookingNow.status).toBe('Driver Assigned');
      expect(String(bookingNow.driverId)).toBe(driverId);

      const driverSign = await apiPost(request, driverToken, `/bookings/${bookingId}/contract/sign`, {
        signatureDataUrl: SIGNATURE_PNG,
      });
      expect(driverSign.status, JSON.stringify(driverSign.body).slice(0, 400)).toBeLessThan(300);
      row = await contractFor(bookingNumber);
      expect(row.stage).toBe('fully_signed');
      expect(row.signatures).toEqual({ customer: true, driver: true, staff: true });
      const verifyAll = await apiGet(request, owner, `/bookings/${bookingId}/contract/archive/verify`);
      expect(verifyAll.body?.ok).toBe(true);

      // ---------- 6.4 Admin visibility mid-lifecycle: dispatch board ----------
      await page.goto('/admin/dispatch');
      await expect(page.locator('main')).toBeVisible({ timeout: 20_000 });
      const dispatchSearch = page.getByPlaceholder(/Search by Booking/i);
      await expect(dispatchSearch).toBeVisible({ timeout: 15_000 });
      await dispatchSearch.fill(bookingNumber);
      await expect(page.locator('main')).toContainText(bookingNumber, { timeout: 15_000 });
      await shot(page, '04-admin-dispatch-board.png');

      // ---------- Driver accepts + arrives → QR pickup → pickup inspection → Ride Started ----------
      const accept = await apiPost(request, driverToken, `/bookings/${bookingId}/transition`, {
        to: 'Driver Accepted',
        clientActionId: `p6-accept-${suffix}`,
      });
      expect(accept.status, JSON.stringify(accept.body).slice(0, 400)).toBeLessThan(300);
      const arrive = await apiPost(request, driverToken, `/bookings/${bookingId}/transition`, {
        to: 'Driver Arrived',
        clientActionId: `p6-arrive-${suffix}`,
      });
      expect(arrive.status, JSON.stringify(arrive.body).slice(0, 400)).toBeLessThan(300);
      bookingNow = dataOf((await apiGet(request, owner, `/bookings/${bookingId}`)).body);
      expect(bookingNow.status).toBe('Driver Arrived');

      const pickupQr = await apiPost(request, owner, '/bookings/qr-verify', {
        qrPassCode: String(bookingNow.qrPickupToken || ''),
        purpose: 'pickup',
      });
      expect(pickupQr.status, JSON.stringify(pickupQr.body).slice(0, 400)).toBeLessThan(300);

      const pickupSubmit = await apiPost(request, owner, '/inspections/staff', {
        bookingId,
        type: 'pickup',
        checklist: { odometerKm: 1250, fuelLevelPct: 85, exteriorOk: true, documentsOk: true },
        meterReading: 1250,
        meterUnit: 'km',
        fuelLevel: 85,
        notes: 'P6 pickup inspection',
        damage: [],
      });
      expect(pickupSubmit.status, JSON.stringify(pickupSubmit.body).slice(0, 400)).toBeLessThan(300);
      const pickupInspectionId = String(pickupSubmit.body?._id || '');
      expect(pickupInspectionId).toBeTruthy();
      const pickupApprove = await apiPost(request, staffToken, `/inspections/${pickupInspectionId}/approve`, {});
      expect(pickupApprove.status, JSON.stringify(pickupApprove.body).slice(0, 400)).toBeLessThan(300);
      bookingNow = dataOf((await apiGet(request, owner, `/bookings/${bookingId}`)).body);
      expect(bookingNow.status, 'approved pickup starts the ride').toBe('Ride Started');
      const inProgress = await apiPost(request, owner, `/bookings/${bookingId}/transition`, {
        to: 'Ride In Progress',
        clientActionId: `p6-progress-${suffix}`,
      });
      expect(inProgress.status, JSON.stringify(inProgress.body).slice(0, 400)).toBeLessThan(300);

      // ---------- 6.2 Partial payment → invoice Partially Paid → receipts ----------
      const partial = round2(total * 0.4);
      const remaining = round2(total - partial);
      const pay1Res = await apiPost(request, owner, '/payments', {
        bookingId,
        amount: partial,
        method: 'UPI',
        providerReference: 'UTR-P6-PARTIAL',
        notes: 'P6 partial payment',
        idempotencyKey: `p6-pay1-${suffix}`,
      });
      expect(pay1Res.status, JSON.stringify(pay1Res.body).slice(0, 400)).toBe(201);
      const pay1 = pay1Res.body;
      expect(String(pay1.paymentNumber || '')).toMatch(/^PAY-/);

      let invoiceNow = (await apiGet(request, owner, `/invoices/${invoiceId}`)).body;
      expect(invoiceNow?.status, 'partial payment marks the invoice Partially Paid').toBe('Partially Paid');
      expect(Number(invoiceNow?.paid)).toBeCloseTo(partial, 2);
      expect(Number(invoiceNow?.balance)).toBeCloseTo(remaining, 2);
      bookingNow = dataOf((await apiGet(request, owner, `/bookings/${bookingId}`)).body);
      expect(Number(bookingNow.paymentSummary?.paid)).toBeCloseTo(partial, 2);
      expect(Number(bookingNow.paymentSummary?.balance)).toBeCloseTo(remaining, 2);

      // Reconciliation report agrees with the ledger (no exception for this booking).
      const reconPartial = await apiGet(request, owner, '/payments/reconciliation');
      expect(reconPartial.status).toBe(200);
      expect(Number(reconPartial.body?.totals?.payments || 0)).toBeGreaterThanOrEqual(partial);
      expect(
        (reconPartial.body?.exceptions ?? []).some((e: any) => String(e.bookingNumber) === bookingNumber),
      ).toBe(false);

      // Receipt payload for the customer.
      const receiptsPartial = await apiGet(request, customerToken, '/portal/receipts');
      expect(receiptsPartial.status).toBe(200);
      expect(
        (receiptsPartial.body?.payments ?? []).some((p: any) => p.paymentNumber === pay1.paymentNumber),
      ).toBe(true);
      const receiptInvoice = (receiptsPartial.body?.invoices ?? []).find(
        (i: any) => i.invoiceNumber === invoiceNumber,
      );
      expect(receiptInvoice?.status).toBe('Partially Paid');
      expect(Number(receiptInvoice?.paid)).toBeCloseTo(partial, 2);

      // Admin invoices + payments pages show the partial state.
      await page.goto('/admin/invoices');
      await expect(page.locator('main')).toContainText(invoiceNumber, { timeout: 20_000 });
      await expect(page.locator('main')).toContainText('Partially Paid');
      await page.goto('/admin/payments');
      await expect(page.locator('main')).toContainText(pay1.paymentNumber, { timeout: 20_000 });

      // Customer portal: invoices tab, receipt tab + receipt modal, payments page.
      await custPage.goto('/customer/invoices');
      const portalInvoices = custPage.locator('main');
      await expect(portalInvoices).toContainText(invoiceNumber, { timeout: 25_000 });
      await expect(portalInvoices).toContainText('Partially Paid');
      await expect(portalInvoices).toContainText(`Paid: ${inr(partial)}`);
      await expect(portalInvoices).toContainText(`Balance: ${inr(remaining)}`);
      await expect(portalInvoices).toContainText('Payment receipts (1)');
      await custPage.getByRole('button', { name: /Payment receipts \(/ }).click();
      await expect(portalInvoices).toContainText(pay1.paymentNumber);
      await custPage.getByRole('button', { name: 'View receipt' }).first().click();
      const receiptModal = custPage.locator('#receipt-print');
      await expect(receiptModal).toBeVisible();
      await expect(receiptModal).toContainText(pay1.paymentNumber);
      await expect(receiptModal).toContainText('UPI');
      await expect(receiptModal).toContainText(inr(partial));
      await shot(custPage, '05-customer-portal-partial-receipt.png');
      await custPage.getByRole('button', { name: 'Close receipt' }).click();
      await custPage.goto('/customer/payments');
      await expect(custPage.locator('main')).toContainText(bookingNumber, { timeout: 25_000 });
      await expect(custPage.locator('main')).toContainText(`Paid: ${inr(partial)}`);
      await expect(custPage.locator('main')).toContainText(`Due: ${inr(remaining)}`);

      // Completion gate: return inspection cannot be submitted while balance remains.
      const blockedReturn = await apiPost(request, owner, '/inspections/staff', {
        bookingId,
        type: 'return',
        checklist: { odometerKm: 1350, fuelLevelPct: 70, exteriorOk: true, documentsOk: true },
        meterReading: 1350,
        meterUnit: 'km',
        fuelLevel: 70,
        notes: 'P6 return inspection (blocked)',
        damage: [],
      });
      expect(blockedReturn.status).toBe(400);
      expect(String(blockedReturn.body?.message || '')).toMatch(/balance must be settled/i);

      // ---------- Final payment settles the invoice ----------
      const pay2Res = await apiPost(request, owner, '/payments', {
        bookingId,
        amount: remaining,
        method: 'Cash',
        notes: 'P6 final settlement',
        idempotencyKey: `p6-pay2-${suffix}`,
      });
      expect(pay2Res.status, JSON.stringify(pay2Res.body).slice(0, 400)).toBe(201);
      const pay2 = pay2Res.body;
      expect(String(pay2.paymentNumber || '')).toMatch(/^PAY-/);

      // Idempotent replay of the same payment key never double-charges.
      const pay2Replay = await apiPost(request, owner, '/payments', {
        bookingId,
        amount: remaining,
        method: 'Cash',
        notes: 'P6 final settlement',
        idempotencyKey: `p6-pay2-${suffix}`,
      });
      expect(pay2Replay.body?.paymentNumber).toBe(pay2.paymentNumber);

      const overpay = await apiPost(request, owner, '/payments', {
        bookingId,
        amount: 1,
        method: 'Cash',
        idempotencyKey: `p6-overpay-${suffix}`,
      });
      expect(overpay.status).toBe(400);
      expect(String(overpay.body?.message || '')).toMatch(/exceeds balance/i);

      invoiceNow = (await apiGet(request, owner, `/invoices/${invoiceId}`)).body;
      expect(invoiceNow?.status, 'settled invoice').toBe('Paid');
      expect(Number(invoiceNow?.paid)).toBeCloseTo(total, 2);
      expect(Number(invoiceNow?.balance)).toBeCloseTo(0, 2);
      bookingNow = dataOf((await apiGet(request, owner, `/bookings/${bookingId}`)).body);
      expect(Number(bookingNow.paymentSummary?.balance)).toBeCloseTo(0, 2);
      expect(Number(bookingNow.paymentSummary?.paid)).toBeCloseTo(total, 2);

      // ---------- Return QR + return inspection → approved → Completed ----------
      const returnQr = await apiPost(request, owner, '/bookings/qr-verify', {
        qrPassCode: String(bookingNow.qrReturnToken || ''),
        purpose: 'return',
      });
      expect(returnQr.status, JSON.stringify(returnQr.body).slice(0, 400)).toBeLessThan(300);
      const returnSubmit = await apiPost(request, owner, '/inspections/staff', {
        bookingId,
        type: 'return',
        checklist: { odometerKm: 1350, fuelLevelPct: 70, exteriorOk: true, documentsOk: true },
        meterReading: 1350,
        meterUnit: 'km',
        fuelLevel: 70,
        notes: 'P6 return inspection',
        damage: [],
      });
      expect(returnSubmit.status, JSON.stringify(returnSubmit.body).slice(0, 400)).toBeLessThan(300);
      const returnInspectionId = String(returnSubmit.body?._id || '');
      expect(returnInspectionId).toBeTruthy();
      const returnApprove = await apiPost(request, staffToken, `/inspections/${returnInspectionId}/approve`, {});
      expect(returnApprove.status, JSON.stringify(returnApprove.body).slice(0, 400)).toBeLessThan(300);
      bookingNow = dataOf((await apiGet(request, owner, `/bookings/${bookingId}`)).body);
      expect(bookingNow.status, 'approved return completes the booking').toBe('Completed');
      expect(bookingNow.completedAt).toBeTruthy();
      expect(bookingNow.returnHandover?.status).toBe('approved');

      // ---------- 6.4 Customer portal: booking, invoice, contract vault ----------
      await custPage.goto('/customer/bookings');
      await expect(custPage.locator('main')).toContainText(bookingNumber, { timeout: 25_000 });
      await custPage.goto(`/customer/bookings/${bookingId}`);
      await expect(custPage.locator('main')).toContainText(bookingNumber, { timeout: 25_000 });
      await expect(custPage.locator('main')).toContainText('Completed');
      await custPage.goto('/customer/invoices');
      await expect(custPage.locator('main')).toContainText(invoiceNumber, { timeout: 25_000 });
      await expect(custPage.locator('main')).toContainText('Paid');
      await expect(custPage.locator('main')).toContainText('Payment receipts (2)');
      await shot(custPage, '06-customer-portal-paid-invoice.png');
      await custPage.goto('/customer/contracts');
      const vault = custPage.locator('main');
      await expect(vault).toContainText(bookingNumber, { timeout: 25_000 });
      await expect(vault).toContainText('Toyota Etios');
      await expect(vault).toContainText('TS09P6CH1');
      const vaultCard = custPage.locator('main section').filter({ hasText: bookingNumber }).first();
      await expect(vaultCard).toContainText(/Customer signed/i);
      await shot(custPage, '07-customer-portal-contracts-vault.png');

      // ---------- 6.4 Admin visibility: bookings list, detail, schedule, contracts, invoices ----------
      await page.goto('/admin/bookings');
      await expect(page.locator('main')).toContainText(bookingNumber, { timeout: 20_000 });
      await shot(page, '08-admin-bookings-list.png');

      await page.goto(`/admin/bookings/${bookingId}`);
      await expect(page.locator('main')).toContainText(bookingNumber, { timeout: 20_000 });
      await expect(page.locator('main')).toContainText('Completed');
      await expect(page.locator('main')).toContainText('TS09P6CH1');
      await expect(page.locator('main')).toContainText(invoiceNumber);
      await shot(page, '09-admin-booking-detail.png');

      await page.goto('/admin/calendar');
      await expect(page.locator('main')).toBeVisible({ timeout: 20_000 });
      const calendarMain = page.locator('main');
      await expect(calendarMain).toContainText('Schedule', { timeout: 20_000 });
      // The trip is a few days out — step forward a week if it is not in the current week view.
      await page.waitForTimeout(600);
      let onCalendar = (await calendarMain.innerText()).includes(bookingNumber);
      for (let i = 0; !onCalendar && i < 2; i += 1) {
        await page.getByRole('button', { name: 'Next period' }).click();
        await page.waitForTimeout(500);
        onCalendar = (await calendarMain.innerText()).includes(bookingNumber);
      }
      expect(onCalendar, 'booking chip appears on the schedule').toBe(true);
      await shot(page, '10-admin-schedule.png');

      await page.goto('/admin/contracts');
      await expect(page.locator('main')).toBeVisible({ timeout: 20_000 });
      await page.locator('input[aria-label="Search contracts"]').fill(bookingNumber);
      await page.getByRole('button', { name: 'Search', exact: true }).click();
      const contractList = page.getByRole('list', { name: 'Contracts' });
      await expect(contractList).toContainText(bookingNumber, { timeout: 20_000 });
      const contractRow = contractList.locator('li').filter({ hasText: bookingNumber }).first();
      await expect(contractRow).toContainText('Fully signed');
      await expect(contractRow).toContainText('TS09P6CH1');
      await contractRow.locator('button').first().click();
      await expect(page.locator('main')).toContainText('Signatures', { timeout: 15_000 });
      await shot(page, '11-admin-contracts.png');

      await page.goto('/admin/invoices');
      await expect(page.locator('main')).toContainText(invoiceNumber, { timeout: 20_000 });
      await expect(page.locator('main')).toContainText('Paid');
      await shot(page, '12-admin-invoices.png');

      await page.goto('/admin/payments');
      await expect(page.locator('main')).toContainText(pay1.paymentNumber, { timeout: 20_000 });
      await expect(page.locator('main')).toContainText(pay2.paymentNumber);
      await shot(page, '13-admin-payments.png');

      const finalRecon = await apiGet(request, owner, '/payments/reconciliation');
      expect(Number(finalRecon.body?.totals?.payments || 0)).toBeGreaterThanOrEqual(total);
      expect(
        (finalRecon.body?.exceptions ?? []).some((e: any) => String(e.bookingNumber) === bookingNumber),
      ).toBe(false);

      // ---------- Self-drive variant: customer + staff signatures only ----------
      const sdCustomerSign = await apiPost(request, customerToken, `/portal/bookings/${bookingSD._id}/contract/sign`, {
        signatureDataUrl: SIGNATURE_PNG,
      });
      expect(sdCustomerSign.status, JSON.stringify(sdCustomerSign.body).slice(0, 400)).toBeLessThan(300);
      let sdRow = await contractFor(String(bookingSD.bookingNumber));
      expect(sdRow.stage).toBe('partially_signed');
      expect(sdRow.signatures).toEqual({ customer: true, driver: false, staff: false });

      const sdDriverSign = await apiPost(request, driverToken, `/bookings/${bookingSD._id}/contract/sign`, {
        signatureDataUrl: SIGNATURE_PNG,
      });
      expect(sdDriverSign.status, 'self-drive bookings reject driver signatures').toBe(403);

      const sdStaffSign = await apiPost(request, owner, `/bookings/${bookingSD._id}/contract/sign`, {
        signatureDataUrl: SIGNATURE_PNG,
      });
      expect(sdStaffSign.status, JSON.stringify(sdStaffSign.body).slice(0, 400)).toBeLessThan(300);
      sdRow = await contractFor(String(bookingSD.bookingNumber));
      expect(sdRow.stage, 'self-drive contract is fully signed without a driver').toBe('fully_signed');
      expect(sdRow.signatures).toEqual({ customer: true, driver: false, staff: true });
    } finally {
      if (custCtx) await custCtx.close().catch(() => undefined);
      if (brand) {
        cleanupReport = await deleteTenantAndVerify(request, platform.token, brand.tenantId, brand.companyId);
        writeCleanupReport('lifecycle', cleanupReport);
      }
    }

    // Cleanup verification only runs when the lifecycle assertions above all passed.
    expect(cleanupReport, 'cleanup ran').toBeTruthy();
    expect(cleanupReport.deleted, 'temp tenant deleted').toBe(true);
    expect(cleanupReport.removedFromList, 'temp tenant gone from platform list').toBe(true);
  });

  test('payments: Razorpay test-mode order → verify records once, signed webhook replay is idempotent, and reconciliation includes the payment', async ({
    request,
  }) => {
    const platform = await loginAs(request, 'platform');
    const suffix = `${Date.now()}`.slice(-7);
    let tenantId = '';
    let companyId = '';
    let cleanupReport: any = null;

    try {
      const brand = await createTempTenant(request, platform.token, { suffix, tag: 'Payments', planCode: 'gold_multi' });
      tenantId = brand.tenantId;
      companyId = brand.companyId;
      const owner = brand.ownerToken;
      const future = new Date(Date.now() + 2 * 365 * 86400000).toISOString();
      const complete = await apiPost(request, owner, '/onboarding/complete', {
        business: { companyName: brand.name, city: 'Hyderabad', state: 'Telangana' },
        branch: { name: 'Payments Hub', code: 'PY-01', city: 'Hyderabad' },
        enabledAssetClasses: ['car'],
        rentalModels: ['selfDrive'],
        offerings: [
          {
            rentalModel: 'selfDrive', enabled: true, assetClasses: ['car'], tripTypes: ['daily'],
            defaults: { rateUnit: 'day', minUnits: 1, includedKm: 100, deposit: 0, driverIncluded: false },
          },
        ],
        vehicles: [
          {
            registrationNumber: 'TS09P6PAY1', assetClass: 'car', model: 'Amaze', make: 'Honda',
            fuelType: 'Petrol', seats: 5, pricePerDay: 2600,
            compliance: {
              rc: { number: 'RC-P6-PAY', validTo: future },
              insurance: { number: 'INS-P6-PAY', validTo: future },
              puc: { number: 'PUC-P6-PAY', validTo: future },
            },
          },
        ],
      });
      expect(complete.status, JSON.stringify(complete.body).slice(0, 500)).toBeLessThan(300);

      const branchId = String(listOf((await apiGet(request, owner, '/branches')).body)[0]?._id || '');
      const vehicle = listOf((await apiGet(request, owner, '/vehicles?limit=50')).body)[0];
      expect(branchId && vehicle?._id).toBeTruthy();
      const pkg = await apiPost(request, owner, '/packages', {
        name: 'Payments Daily Sedan', vehicleCategory: 'Sedan', assetClass: 'car', rentalModel: 'selfDrive',
        tripType: 'Daily Rental', hours: 8, km: 100, basePrice: 4000, extraKmRate: 18, extraHourRate: 250,
        driverAllowance: 0, driverPerDay: 0,
      });
      expect(pkg.status, JSON.stringify(pkg.body).slice(0, 400)).toBeLessThan(300);

      const cust = await apiPost(request, owner, '/customers', { name: 'Payments Customer', phone: randomPhone() });
      expect(cust.status).toBeLessThan(300);
      const customerId = String(cust.body?._id || '');
      const book = await apiPost(request, owner, '/bookings', {
        branchId,
        customerId,
        vehicleId: String(vehicle._id),
        packageId: String(pkg.body?._id),
        bookingType: 'one-way',
        assetClass: 'car',
        rentalModel: 'selfDrive',
        tripType: 'daily',
        trip: { pickup: 'Hitech City', drop: 'Secunderabad' },
        scheduledAt: new Date(Date.now() + 2 * 86400000).toISOString(),
        estimatedHours: 8,
        estimatedKm: 100,
        withDriver: false,
      });
      expect(book.status, JSON.stringify(book.body).slice(0, 500)).toBeLessThan(300);
      const bookingId = String(book.body?._id || '');
      const bookingNumber = String(book.body?.bookingNumber || '');
      const total = round2(Number(book.body?.pricingSnapshot?.total || 0));
      expect(bookingId && total > 0).toBeTruthy();

      const inv = await apiPost(request, owner, `/invoices/from-booking/${bookingId}`, {});
      expect(inv.status, JSON.stringify(inv.body).slice(0, 400)).toBeLessThan(300);
      const invoiceId = String(inv.body?._id || '');
      expect(inv.body?.status).toBe('Issued');

      const keySecret = envValue('RAZORPAY_KEY_SECRET');
      const webhookSecret = envValue('RAZORPAY_WEBHOOK_SECRET') || keySecret;
      if (!keySecret) test.skip(true, 'RAZORPAY_KEY_SECRET is not configured for signature checks');

      // ---------- Order → verify (test-mode Razorpay) ----------
      const partial = round2(total / 2);
      const order1 = await apiPost(request, owner, '/payments/razorpay/order', { bookingId, amount: partial });
      if (order1.status >= 400) {
        const msg = String(order1.body?.message || '');
        if (/gateway|unavailable|not configured|credentials|Razorpay is NOT configured/i.test(msg)) {
          test.skip(true, `Razorpay test gateway unavailable: ${msg}`);
        }
      }
      expect(order1.status, JSON.stringify(order1.body).slice(0, 400)).toBeLessThan(300);
      const orderId1 = String(order1.body?.orderId || '');
      expect(orderId1).toBeTruthy();
      expect(String(order1.body?.keyId || '')).toMatch(/^rzp_test_/);

      const paymentId1 = `pay_p6verify_${suffix}`;
      const sig1 = crypto.createHmac('sha256', keySecret).update(`${orderId1}|${paymentId1}`).digest('hex');
      const badVerify = await apiPost(request, owner, '/payments/razorpay/verify', {
        bookingId,
        razorpayOrderId: orderId1,
        razorpayPaymentId: paymentId1,
        razorpaySignature: 'deadbeef',
      });
      expect(badVerify.status).toBe(400);
      expect(String(badVerify.body?.message || '')).toMatch(/signature/i);

      const verify1 = await apiPost(request, owner, '/payments/razorpay/verify', {
        bookingId,
        razorpayOrderId: orderId1,
        razorpayPaymentId: paymentId1,
        razorpaySignature: sig1,
      });
      expect(verify1.status, JSON.stringify(verify1.body).slice(0, 400)).toBeLessThan(300);
      const gatewayPayment = verify1.body?.payment;
      expect(String(gatewayPayment?.paymentNumber || '')).toMatch(/^PAY-/);
      expect(gatewayPayment?.method).toBe('Online gateway');
      expect(gatewayPayment?.provider).toBe('razorpay');
      expect(Number(gatewayPayment?.amount)).toBeCloseTo(partial, 2);

      let invoiceNow = (await apiGet(request, owner, `/invoices/${invoiceId}`)).body;
      expect(invoiceNow?.status).toBe('Partially Paid');
      expect(Number(invoiceNow?.paid)).toBeCloseTo(partial, 2);

      // ---------- Webhook: invalid signature rejected, signed replay recorded once ----------
      const order2 = await apiPost(request, owner, '/payments/razorpay/order', { bookingId });
      expect(order2.status, JSON.stringify(order2.body).slice(0, 400)).toBeLessThan(300);
      const orderId2 = String(order2.body?.orderId || '');
      const remaining = round2(total - partial);
      expect(Number(order2.body?.amount)).toBeCloseTo(remaining, 2);

      const webhookPaymentId = `pay_p6webhook_${suffix}`;
      const rawBody = JSON.stringify({
        entity: 'event',
        account_id: 'acc_p6',
        event: 'payment.captured',
        payload: {
          payment: {
            entity: {
              id: webhookPaymentId,
              entity: 'payment',
              amount: Math.round(remaining * 100),
              currency: 'INR',
              status: 'captured',
              order_id: orderId2,
              method: 'upi',
            },
          },
        },
      });
      const webhookSig = crypto.createHmac('sha256', webhookSecret).update(rawBody).digest('hex');
      const postWebhook = async (signature: string) => {
        const res = await request.post(`${API_BASE}/payments/razorpay/webhook`, {
          headers: { 'content-type': 'application/json', 'x-razorpay-signature': signature },
          data: rawBody,
          timeout: 30_000,
        });
        return { status: res.status(), body: await res.json().catch(() => null) };
      };

      const badWebhook = await postWebhook('deadbeef');
      expect(badWebhook.body?.success).toBe(false);
      expect(String(badWebhook.body?.message || '')).toMatch(/Invalid webhook signature/i);

      const firstHook = await postWebhook(webhookSig);
      expect(firstHook.status).toBe(200);
      expect(firstHook.body?.success).toBe(true);
      expect(firstHook.body?.processed).toBe(true);
      expect(String(firstHook.body?.payment?.paymentNumber || '')).toMatch(/^PAY-/);
      expect(firstHook.body?.payment?.providerReference).toBe(webhookPaymentId);

      const secondHook = await postWebhook(webhookSig);
      expect(secondHook.status).toBe(200);
      expect(secondHook.body?.processed, 'replayed webhook must not create a second payment').not.toBe(true);

      invoiceNow = (await apiGet(request, owner, `/invoices/${invoiceId}`)).body;
      expect(invoiceNow?.status).toBe('Paid');
      expect(Number(invoiceNow?.paid)).toBeCloseTo(total, 2);
      expect(Number(invoiceNow?.balance)).toBeCloseTo(0, 2);

      const payments = listOf((await apiGet(request, owner, `/payments?bookingId=${bookingId}&limit=50`)).body);
      expect(payments, 'verify + first webhook = two payments only').toHaveLength(2);
      expect(payments.filter((p: any) => p.provider === 'razorpay')).toHaveLength(2);
      const paidSum = round2(payments.reduce((sum: number, p: any) => sum + Number(p.amount || 0), 0));
      expect(paidSum).toBeCloseTo(total, 2);

      const recon = await apiGet(request, owner, '/payments/reconciliation');
      expect(recon.status).toBe(200);
      expect(Number(recon.body?.totals?.payments || 0)).toBeGreaterThanOrEqual(total);
      expect(
        (recon.body?.exceptions ?? []).some((e: any) => String(e.bookingNumber) === bookingNumber),
        'reconciliation shows no exceptions for the settled booking',
      ).toBe(false);
      const runs = listOf((await apiGet(request, owner, '/payments/reconciliation/runs?limit=5')).body);
      expect(runs.length).toBeGreaterThan(0);
      expect(runs[0]?.totals?.payments).toBeGreaterThanOrEqual(total);
    } finally {
      if (tenantId) {
        cleanupReport = await deleteTenantAndVerify(request, platform.token, tenantId, companyId);
        writeCleanupReport('razorpay-payments', cleanupReport);
      }
    }

    expect(cleanupReport, 'cleanup ran').toBeTruthy();
    expect(cleanupReport.deleted, 'temp tenant deleted').toBe(true);
    expect(cleanupReport.removedFromList, 'temp tenant gone from platform list').toBe(true);
  });
});
