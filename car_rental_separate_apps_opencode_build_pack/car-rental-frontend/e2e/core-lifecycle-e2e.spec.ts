import fs from 'node:fs';
import { test, expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import {
  API_BASE,
  COMPANY_ID,
  CREDENTIALS,
  apiGet,
  apiPatch,
  apiPost,
  auth,
  loginAs,
  randomPhone,
  uniqueToken,
} from './helpers';
import { customerLogin, staffGoto, staffLogin } from './helpers/ui';

/**
 * Complete Admin → Fleet/Dispatcher → Driver → Customer lifecycle.
 *
 * Real UI actions cover lead intake/assignment/conversion, fleet vehicle and
 * 4-step driver onboarding, booking wizard, dispatch assignment, driver shift
 * acceptance, payments, and invoice/roles screens. Supporting verification,
 * contract, handover/inspection, damage-claim and finance assertions run
 * through the same role sessions/API so every server gate is asserted.
 */

const FATAL =
  /Something went wrong|Failed to fetch dynamically imported module|ChunkLoadError|Application error/i;
const LOCK_BANNER = /ACCOUNT LOCKED|GRACE PERIOD ELAPSED|Freeze Mode/i;
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const SIGNATURE_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

type PageHandle = { context: BrowserContext; page: Page };

async function newPage(browser: Browser): Promise<PageHandle> {
  const context = await browser.newContext({
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:5174',
    viewport: { width: 1440, height: 900 },
    ignoreHTTPSErrors: true,
  });
  context.setDefaultTimeout(20_000);
  const page = await context.newPage();
  return { context, page };
}

async function openStaff(browser: Browser, role: Exclude<keyof typeof CREDENTIALS, 'customer'>) {
  const handle = await newPage(browser);
  await staffLogin(handle.page, role);
  return handle;
}

async function selectHub(page: Page, hubId: string, hubName: string) {
  const changed = await page.evaluate((id) => {
    const selects = Array.from(document.querySelectorAll('header select')) as HTMLSelectElement[];
    const select = selects.find((s) => Array.from(s.options).some((o) => o.value === id));
    if (!select) return false;
    select.value = id;
    select.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  }, hubId);
  expect(changed, `hub selector accepts ${hubName}`).toBe(true);
  await expect
    .poll(async () => (await page.locator('body').innerText()).includes(hubName), { timeout: 10_000 })
    .toBe(true);
  await page.waitForTimeout(350);
}

async function clickCustomOption(page: Page, triggerSelector: string, optionText: string | RegExp) {
  await page.locator(triggerSelector).click();
  const option = page
    .locator('[role="listbox"] [role="option"] button')
    .filter({ hasText: optionText })
    .first();
  await expect(option).toBeVisible({ timeout: 10_000 });
  await option.click();
}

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

async function portalEmailLogin(page: Page, email: string, password: string) {
  await page.goto('/customer/login', { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: /email address/i }).click();
  await page.locator('#portal-email').fill(email);
  await page.locator('#portal-password').fill(password);
  await page.getByRole('button', { name: /sign in to customer portal/i }).click();
  await page.waitForURL(/\/customer\/dashboard/, { timeout: 25_000 });
  await expect(page.locator('main')).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('body')).not.toContainText(FATAL);
}

function bodyData<T = any>(body: any): T {
  return (body?.data ?? body) as T;
}

const inspectionChecklist = (km: number, fuel = 80) => ({
  odometerKm: km,
  fuelLevelPct: fuel,
  exteriorOk: true,
  documentsOk: true,
});

test.describe.configure({ timeout: 1_200_000 });

test.describe('Core application lifecycle — Admin → Fleet/Dispatcher → Driver → Customer', () => {
  test('lead → KYC → fleet → booking → contract → dispatch → pickup/return → finance → completed trip', async ({ browser, request }) => {
    test.setTimeout(900_000);
    const tag = uniqueToken('core').replace(/[^a-z0-9]/gi, '').slice(-8);
    const leadName = `E2E Core Lead ${tag}`;
    const leadPhone = randomPhone();
    const customerName = `E2E Core Customer ${tag}`;
    const customerEmail = `e2e.core.${tag}@example.com`;
    const customerPassword = `VedaCore#${tag.slice(0, 4)}!`;
    const vehicleReg = `KA01CR${String(Date.now()).slice(-6)}`;
    const driverName = `E2E Core Driver ${tag}`;
    const driverEmail = `e2e.core.driver.${tag}@example.com`;
    const driverPassword = `VedaCoreDriver#${tag.slice(0, 4)}!`;

    const contexts: BrowserContext[] = [];
    const evidence: any = { startedAt: new Date().toISOString(), tag, steps: {} };
    let ownerToken = '';
    let bookingId = '';
    let vehicleId = '';
    let driverId = '';
    let templateId = '';
    let leadId = '';
    let leadCustomerId = '';
    let portalCustomerId = '';
    let customerToken = '';
    let dispatcherToken = '';
    let bookingAgentToken = '';
    let fleetToken = '';
    let accountantToken = '';
    let driverToken = '';

    const track = (h: PageHandle) => {
      contexts.push(h.context);
      return h;
    };

    try {
      // Shared Owner session for fixtures/UI; other role pages stay isolated.
      const owner = track(await openStaff(browser, 'tenant'));
      ownerToken = (await loginAs(request, 'tenant')).token;
      const fleet = track(await openStaff(browser, 'fleet'));
      const booking = track(await openStaff(browser, 'booking'));
      const dispatcher = track(await openStaff(browser, 'dispatcher'));
      const accountant = track(await openStaff(browser, 'accountant'));
      const salesApi = await loginAs(request, 'sales');
      fleetToken = (await loginAs(request, 'fleet')).token;
      dispatcherToken = (await loginAs(request, 'dispatcher')).token;
      bookingAgentToken = (await loginAs(request, 'booking')).token;
      accountantToken = (await loginAs(request, 'accountant')).token;

      const branchRes = await apiGet(request, ownerToken, '/branches');
      const branches: any[] = Array.isArray(branchRes.body) ? branchRes.body : branchRes.body?.data ?? [];
      const hsr = branches.find((b) => String(b.name).includes('HSR')) ?? branches[0];
      expect(hsr?._id, 'demo HSR branch').toBeTruthy();
      const hsrId = String(hsr._id);
      const hsrName = String(hsr.name);
      evidence.branch = { id: hsrId, name: hsrName };

      await selectHub(fleet.page, hsrId, hsrName);
      await selectHub(booking.page, hsrId, hsrName);
      await selectHub(dispatcher.page, hsrId, hsrName);
      await selectHub(accountant.page, hsrId, hsrName);

      // ---------- 1) Lead intake → assignment → Sales visibility → conversion ----------
      await staffGoto(owner.page, 'tenant', '/admin/leads');
      await owner.page.getByRole('button', { name: /^New lead$/i }).click();
      const leadDrawer = owner.page.getByRole('dialog', { name: 'New lead' });
      await expect(leadDrawer).toBeVisible({ timeout: 10_000 });
      await leadDrawer.locator('#ld-name').fill(leadName);
      await leadDrawer.locator('#ld-phone').fill(leadPhone);
      const leadWait = owner.page.waitForResponse(
        (r) => r.url().endsWith('/api/v1/leads') && r.request().method() === 'POST',
        { timeout: 20_000 },
      );
      await leadDrawer.getByRole('button', { name: 'Create lead' }).click();
      const leadRes = await leadWait;
      expect(leadRes.status(), await leadRes.text().catch(() => '')).toBe(201);
      const leadBody = bodyData(await leadRes.json());
      leadId = String(leadBody?._id || '');
      expect(leadId, 'lead id created from UI').toBeTruthy();
      await expect(leadDrawer).toBeHidden({ timeout: 15_000 });
      await expect(owner.page.locator('main')).toContainText(leadName, { timeout: 15_000 });

      const salesExecRes = await apiGet(request, ownerToken, '/users/sales-executives');
      const salesExec = bodyData<any[]>(salesExecRes.body)[0];
      expect(salesExec?._id).toBeTruthy();
      const assigned = await apiPost(request, ownerToken, `/leads/${leadId}/assign`, {
        assignedUserId: String(salesExec._id),
      });
      expect([200, 201]).toContain(assigned.status);
      const noted = await apiPost(request, ownerToken, `/leads/${leadId}/notes`, {
        note: 'E2E Core follow-up: customer wants Sedan with driver',
      });
      expect(noted.status).toBeLessThan(400);
      const salesLead = await apiGet(
        request,
        salesApi.token,
        `/leads?limit=25&search=${encodeURIComponent(leadName)}`,
      );
      expect(salesLead.status).toBe(200);
      const salesRows = bodyData<any[]>(salesLead.body);
      expect(salesRows.find((l) => l._id === leadId)?.assignedUserId).toBe(String(salesExec._id));

      await owner.page.goto(`/admin/leads/${leadId}`, { waitUntil: 'domcontentloaded' });
      await expect(owner.page.locator('main')).toBeVisible({ timeout: 20_000 });
      await owner.page.getByRole('button', { name: /^Convert to customer$/ }).click();
      const convertDialog = owner.page.getByRole('dialog').filter({ hasText: /Convert lead\?/ });
      await expect(convertDialog).toBeVisible({ timeout: 10_000 });
      const convertWait = owner.page.waitForResponse(
        (r) => r.url().includes(`/leads/${leadId}/convert`) && r.request().method() === 'POST',
        { timeout: 20_000 },
      );
      await convertDialog.getByRole('button', { name: 'Convert', exact: true }).click();
      const convertRes = await convertWait;
      expect([200, 201], await convertRes.text().catch(() => '')).toContain(convertRes.status());
      await expect(owner.page).toHaveURL(/\/admin\/customers/, { timeout: 20_000 });
      const leadAfter = await apiGet(request, ownerToken, `/leads/${leadId}`);
      leadCustomerId = String(leadAfter.body?.customerId || '');
      expect(leadCustomerId, 'lead converted to customer').toBeTruthy();
      evidence.steps.lead = { leadId, leadCustomerId, assignedTo: salesExec.name };

      // Dedicated portal-enabled customer for the customer-driven KYC/handover flow.
      const createCustomerRes = await apiPost(request, ownerToken, '/customers', {
        name: customerName,
        phone: randomPhone(),
        email: customerEmail,
        branchId: hsrId,
        notes: `E2E Core portal customer ${tag}`,
      });
      expect(createCustomerRes.status, JSON.stringify(createCustomerRes.body).slice(0, 400)).toBe(201);
      const createdCustomer = bodyData(createCustomerRes.body);
      portalCustomerId = String(createdCustomer?._id || '');
      expect(portalCustomerId).toBeTruthy();
      const inviteUrl = String(createdCustomer?.portalInviteUrl || '');
      const inviteToken = new URL(inviteUrl).searchParams.get('token') || '';
      expect(inviteToken).toMatch(/^[a-f0-9]{64}$/i);
      const accepted = await apiPost(request, undefined, '/auth/accept-invite', {
        token: inviteToken,
        newPassword: customerPassword,
      });
      expect(accepted.status).toBe(200);
      const customerAuth = await apiPost(request, undefined, '/auth/login', {
        email: customerEmail,
        password: customerPassword,
        role: 'CUSTOMER',
        companyId: COMPANY_ID,
      });
      expect(customerAuth.status, JSON.stringify(customerAuth.body).slice(0, 300)).toBe(200);
      customerToken = String(customerAuth.body?.accessToken || '');
      expect(customerToken).toBeTruthy();

      const customerCtx = await newPage(browser);
      contexts.push(customerCtx.context);
      await portalEmailLogin(customerCtx.page, customerEmail, customerPassword);
      evidence.steps.customerPortalLogin = { email: customerEmail, portalCustomerId };

      // ---------- 2) Deterministic active car inspection template ----------
      const templateRes = await apiPost(request, ownerToken, '/inspections/templates', {
        name: `E2E Core Inspection ${tag}`,
        assetClass: 'car',
        version: 'v1',
        active: true,
        items: [
          { key: 'odometerKm', label: 'Odometer', required: true, type: 'number' },
          { key: 'fuelLevelPct', label: 'Fuel level %', required: true, type: 'number' },
          { key: 'exteriorOk', label: 'Exterior OK', required: true, type: 'boolean' },
          { key: 'documentsOk', label: 'Documents OK', required: true, type: 'boolean' },
        ],
      });
      expect([200, 201], JSON.stringify(templateRes.body).slice(0, 300)).toContain(templateRes.status);
      templateId = String(bodyData(templateRes.body)?._id || '');
      expect(templateId).toBeTruthy();
      evidence.steps.inspectionTemplate = { templateId };

      // ---------- 3) Fleet: vehicle + compliance + driver via real UI ----------
      await fleet.page.goto('/admin/vehicles', { waitUntil: 'domcontentloaded' });
      await expect(fleet.page.locator('main')).toBeVisible({ timeout: 20_000 });
      await fleet.page.getByRole('button', { name: /^\+ Add vehicle$/ }).click();
      const vehicleDrawer = fleet.page.getByRole('dialog', { name: 'Add a vehicle' });
      await expect(vehicleDrawer).toBeVisible({ timeout: 10_000 });
      await vehicleDrawer.locator('#vh-reg').fill(vehicleReg);
      await clickCustomOption(fleet.page, '#vh-cat', /Sedan/i);
      await vehicleDrawer.locator('#vh-make').fill('Maruti');
      await vehicleDrawer.locator('#vh-model').fill('Ciaz');
      await vehicleDrawer.locator('#vh-price').fill('3500');
      const vehicleWait = fleet.page.waitForResponse(
        (r) => r.url().endsWith('/api/v1/vehicles') && r.request().method() === 'POST',
        { timeout: 20_000 },
      );
      await vehicleDrawer.getByRole('button', { name: 'Add vehicle', exact: true }).click();
      const vehicleRes = await vehicleWait;
      expect(vehicleRes.status(), await vehicleRes.text().catch(() => '')).toBe(201);
      const vehicleBody = bodyData(await vehicleRes.json());
      vehicleId = String(vehicleBody?._id || '');
      expect(vehicleId).toBeTruthy();
      await expect(vehicleDrawer).toBeHidden({ timeout: 15_000 });
      if (String(vehicleBody?.branchId || '') !== hsrId) {
        const moved = await apiPatch(request, fleetToken, `/vehicles/${vehicleId}`, { branchId: hsrId });
        expect(moved.status).toBeLessThan(400);
      }
      for (const type of ['rc', 'insurance', 'puc']) {
        const doc = await apiPost(request, fleetToken, `/vehicles/${vehicleId}/compliance`, {
          type,
          policyNo: `E2E-CORE-${type.toUpperCase()}-${tag}`,
          provider: 'E2E Core',
          validTo: new Date(Date.now() + 365 * 86_400_000).toISOString(),
        });
        expect(doc.status, JSON.stringify(doc.body).slice(0, 300)).toBeLessThan(400);
      }

      await fleet.page.goto('/admin/drivers', { waitUntil: 'domcontentloaded' });
      await expect(fleet.page.locator('main')).toBeVisible({ timeout: 20_000 });
      await fleet.page.getByRole('button', { name: /^\+ Add driver$/ }).click();
      const driverDrawer = fleet.page.getByRole('dialog', { name: 'Add a driver' });
      await expect(driverDrawer).toBeVisible({ timeout: 10_000 });
      await driverDrawer.locator('#dr-name').fill(driverName);
      await driverDrawer.locator('#dr-phone').fill(randomPhone());
      await driverDrawer.locator('#dr-email').fill(driverEmail);
      await driverDrawer.getByRole('button', { name: /Next: License & Experience/ }).click();
      await driverDrawer.locator('#dr-lic-no').fill(`KA012020${tag.slice(0, 6).toUpperCase()}`);
      await driverDrawer.getByRole('button', { name: /Next: Govt Verification/ }).click();
      let prematureDriverPost = false;
      const onDriverRequest = (req: any) => {
        if (req.method() === 'POST' && String(req.url()).endsWith('/api/v1/drivers')) {
          prematureDriverPost = true;
        }
      };
      fleet.page.on('request', onDriverRequest);
      await driverDrawer.getByRole('button', { name: /Next: Hub & Payroll/ }).click();
      await expect(driverDrawer.getByRole('button', { name: /Save New Driver/ })).toBeVisible({ timeout: 10_000 });
      await fleet.page.waitForTimeout(500);
      expect(prematureDriverPost, 'Next: Hub & Payroll must not submit the driver form early').toBe(false);
      fleet.page.off('request', onDriverRequest);
      await driverDrawer.locator('#dr-branch').click();
      const hsrOption = fleet.page
        .locator('[role="listbox"] [role="option"] button')
        .filter({ hasText: /HSR/i })
        .first();
      if (await hsrOption.count()) await hsrOption.click();
      const driverWait = fleet.page.waitForResponse(
        (r) => r.url().endsWith('/api/v1/drivers') && r.request().method() === 'POST',
        { timeout: 20_000 },
      );
      await driverDrawer.getByRole('button', { name: /Save New Driver/ }).evaluate((el: HTMLButtonElement) => el.click());
      const driverRes = await driverWait;
      expect(driverRes.status(), await driverRes.text().catch(() => '')).toBe(201);
      const driverBody = await driverRes.json();
      driverId = String(driverBody?.driver?._id || '');
      const tempPassword = String(driverBody?.credentials?.temporaryPassword || '');
      const driverLoginEmail = String(driverBody?.credentials?.email || driverEmail);
      expect(driverId).toBeTruthy();
      expect(tempPassword).toBeTruthy();
      await expect(fleet.page.getByRole('heading', { name: 'Driver Created Successfully!' })).toBeVisible({ timeout: 15_000 });
      await fleet.page.getByRole('button', { name: /Close & Finish/ }).click();
      await expect(driverDrawer).toBeHidden({ timeout: 10_000 });
      evidence.steps.fleet = { vehicleId, vehicleReg, driverId, driverLoginEmail, templateId };

      // ---------- 4) Booking Agent creates booking in the wizard ----------
      await booking.page.goto('/admin/bookings/new', { waitUntil: 'domcontentloaded' });
      await expect(booking.page.locator('main')).toBeVisible({ timeout: 20_000 });
      await booking.page.locator('button[aria-label="Customer"]').click();
      await booking.page.locator('input[aria-label="Filter Customer"]').fill(customerName);
      await booking.page
        .locator('[role="listbox"][aria-label="Customer"] [role="option"] button')
        .filter({ hasText: customerName })
        .first()
        .click();
      await booking.page.getByRole('button', { name: 'Continue', exact: true }).click();

      await booking.page.locator('#bw-pickup').fill('Bengaluru');
      await booking.page.locator('#bw-drop').fill('Mysuru');
      const tripDate = new Date();
      tripDate.setDate(tripDate.getDate() + 45);
      await pickDate(booking.page, '#bw-when', tripDate);
      await booking.page.getByRole('button', { name: 'Continue', exact: true }).click();

      await booking.page.getByRole('button', { name: 'Show all fleet' }).click();
      await booking.page.locator('button[aria-label="Vehicle"]').click();
      await booking.page.locator('input[aria-label="Filter Vehicle"]').fill(vehicleReg);
      const vehicleOption = booking.page
        .locator('[role="listbox"][aria-label="Vehicle"] [role="option"] button')
        .filter({ hasText: vehicleReg })
        .first();
      await expect(vehicleOption).toBeVisible({ timeout: 15_000 });
      await vehicleOption.click();
      const firstPackage = booking.page.locator('button[aria-pressed]').filter({ hasText: /base/i }).first();
      if (await firstPackage.count()) await firstPackage.click();
      await booking.page.getByRole('button', { name: 'Continue', exact: true }).click();

      const serverPrice = booking.page.getByText(/Server price/i).first();
      const priceContinue = booking.page.getByRole('button', { name: 'Continue', exact: true });
      for (let attempt = 0; attempt < 4; attempt += 1) {
        await booking.page.waitForTimeout(500);
        const ready =
          (await serverPrice.isVisible().catch(() => false)) &&
          (await priceContinue.isEnabled().catch(() => false));
        if (ready) break;
        const calc = booking.page.getByRole('button', { name: /Calculate price|Recalculate/i }).first();
        if ((await calc.count()) && (await calc.isEnabled().catch(() => false))) {
          await calc.click();
          await booking.page.waitForTimeout(900);
        }
      }
      await expect(serverPrice).toBeVisible({ timeout: 25_000 });
      await expect(priceContinue).toBeEnabled({ timeout: 15_000 });
      await priceContinue.click();
      await booking.page.getByRole('button', { name: 'Continue', exact: true }).click();

      const bookingWait = booking.page.waitForResponse(
        (r) => r.url().endsWith('/api/v1/bookings') && r.request().method() === 'POST',
        { timeout: 25_000 },
      );
      await booking.page.getByRole('button', { name: 'Confirm booking', exact: true }).click();
      const bookingRes = await bookingWait;
      const bookingText = await bookingRes.text();
      expect([200, 201], bookingText.slice(0, 500)).toContain(bookingRes.status());
      const bookingData = bodyData<any>(JSON.parse(bookingText));
      bookingId = String(bookingData?._id || '');
      const bookingNumber = String(bookingData?.bookingNumber || '');
      const originalTotal = Number(bookingData?.pricingSnapshot?.total || 0);
      expect(bookingId).toBeTruthy();
      expect(bookingNumber).toMatch(/^BK-/);
      expect(originalTotal).toBeGreaterThan(0);
      await expect(booking.page.getByText(bookingNumber).first()).toBeVisible({ timeout: 15_000 });
      const viewNow = booking.page.getByRole('button', { name: /View booking now/i }).first();
      if (await viewNow.isVisible().catch(() => false)) await viewNow.click();
      await booking.page.waitForTimeout(500);
      let currentBooking = bodyData<any>((await apiGet(request, ownerToken, `/bookings/${bookingId}`)).body);
      expect(currentBooking.status).toBe('Confirmed');
      const pickupToken = String(currentBooking.qrPickupToken || '');
      const returnToken = String(currentBooking.qrReturnToken || '');
      expect(pickupToken).toBeTruthy();
      expect(returnToken).toBeTruthy();
      evidence.steps.booking = {
        bookingId,
        bookingNumber,
        total: originalTotal,
        pickupToken: Boolean(pickupToken),
        returnToken: Boolean(returnToken),
      };

      // Customer sees booking immediately in portal.
      await customerCtx.page.goto('/customer/bookings', { waitUntil: 'domcontentloaded' });
      await expect(customerCtx.page.locator('main')).toContainText(bookingNumber, { timeout: 20_000 });
      evidence.steps.customerSeesBooking = bookingNumber;

      // ---------- 5) Contract checklist, e-sign, staff + customer signatures ----------
      const checklist = await apiPost(request, ownerToken, `/bookings/${bookingId}/contract/checklist`, {
        odometerKm: 100,
        fuelLevelPct: 85,
        exteriorScratches: [],
        interiorClean: true,
        notes: 'E2E Core pre-trip contract checklist',
      });
      expect(checklist.status).toBeLessThan(400);
      const envelope = await apiPost(request, ownerToken, `/bookings/${bookingId}/esign/start`, {});
      expect([200, 201], JSON.stringify(envelope.body).slice(0, 300)).toContain(envelope.status);
      expect(String(bodyData(envelope.body)?._id || '')).toBeTruthy();
      const badSig = await apiPost(request, ownerToken, `/bookings/${bookingId}/contract/sign`, {
        signatureDataUrl: 'not-a-signature',
      });
      expect(badSig.status).toBe(400);
      const seededDriver = await loginAs(request, 'driver');
      const driverSign = await apiPost(request, seededDriver.token, `/bookings/${bookingId}/contract/sign`, {
        signatureDataUrl: SIGNATURE_PNG,
      });
      expect(driverSign.status).toBe(403);
      const staffSign = await apiPost(request, ownerToken, `/bookings/${bookingId}/contract/sign`, {
        signatureDataUrl: SIGNATURE_PNG,
      });
      expect([200, 201], JSON.stringify(staffSign.body).slice(0, 300)).toContain(staffSign.status);
      const customerSign = await apiPost(request, customerToken, `/portal/bookings/${bookingId}/contract/sign`, {
        signatureDataUrl: SIGNATURE_PNG,
      });
      expect([200, 201], JSON.stringify(customerSign.body).slice(0, 300)).toContain(customerSign.status);
      const ownerArchive = await apiGet(request, ownerToken, `/bookings/${bookingId}/contract/archive/verify`);
      expect(ownerArchive.status).toBe(200);
      expect(ownerArchive.body?.ok, JSON.stringify(ownerArchive.body).slice(0, 300)).toBe(true);
      const customerArchive = await apiGet(request, customerToken, `/portal/bookings/${bookingId}/contract/archive/verify`);
      expect(customerArchive.status).toBe(200);
      expect(customerArchive.body?.ok).toBe(true);
      evidence.steps.contract = { staffSigned: true, customerSigned: true, archiveVerified: true };

      // ---------- 6) Customer KYC upload → reject → resubmit → verify ----------
      const wrongKycUpload = await request.post(`${API_BASE}/portal/kyc/upload`, {
        headers: auth(accountantToken),
        multipart: { file: { name: 'unauthorized-kyc.png', mimeType: 'image/png', buffer: PNG } },
      });
      expect(wrongKycUpload.status()).toBe(403);
      const kycUpload = await request.post(`${API_BASE}/portal/kyc/upload`, {
        headers: auth(customerToken),
        multipart: { file: { name: 'e2e-core-kyc.png', mimeType: 'image/png', buffer: PNG } },
      });
      expect(kycUpload.status(), await kycUpload.text().catch(() => '')).toBe(201);
      const kycUploadBody = await kycUpload.json();
      const kycUrl = String(kycUploadBody.url || '');
      expect(kycUrl).toBeTruthy();

      const kycPayload = {
        bookingId,
        type: 'kyc',
        kycData: {
          panNumber: 'ABCDE1234F',
          aadhaarNumber: '123456789012',
          panFrontUrl: kycUrl,
          aadhaarFrontUrl: kycUrl,
          customerPhotoUrl: kycUrl,
        },
        handoverData: inspectionChecklist(100, 85),
      };
      const kycSubmit1 = await apiPost(request, customerToken, '/portal/handover', kycPayload);
      expect([200, 201], JSON.stringify(kycSubmit1.body).slice(0, 400)).toContain(kycSubmit1.status);
      const kycInspection1 = String(bodyData(kycSubmit1.body)?.inspection?._id || kycSubmit1.body?.inspection?._id || '');
      expect(kycInspection1).toBeTruthy();
      const kycReject = await apiPost(request, ownerToken, `/inspections/${kycInspection1}/reject`, {
        reason: 'PAN image unreadable, resubmit clear copy',
      });
      expect([200, 201], JSON.stringify(kycReject.body).slice(0, 400)).toContain(kycReject.status);
      currentBooking = bodyData<any>((await apiGet(request, ownerToken, `/bookings/${bookingId}`)).body);
      expect(currentBooking.kycDocuments?.status).toBe('rejected');

      const kycSubmit2 = await apiPost(request, customerToken, '/portal/handover', kycPayload);
      expect([200, 201], JSON.stringify(kycSubmit2.body).slice(0, 400)).toContain(kycSubmit2.status);
      const kycInspection2 = String(bodyData(kycSubmit2.body)?.inspection?._id || kycSubmit2.body?.inspection?._id || '');
      expect(kycInspection2).toBeTruthy();
      const kycApprove = await apiPost(request, ownerToken, `/inspections/${kycInspection2}/approve`, {});
      expect([200, 201], JSON.stringify(kycApprove.body).slice(0, 400)).toContain(kycApprove.status);
      currentBooking = bodyData<any>((await apiGet(request, ownerToken, `/bookings/${bookingId}`)).body);
      expect(currentBooking.kycDocuments?.status).toBe('verified');
      const ownerCustomer = await apiGet(request, ownerToken, `/customers/${portalCustomerId}`);
      expect(ownerCustomer.status).toBe(200);
      expect(ownerCustomer.body?.savedKyc?.status).toBe('verified');
      const accountantCustomer = await apiGet(request, accountantToken, `/customers/${portalCustomerId}`);
      expect(accountantCustomer.status).toBe(200);
      expect(accountantCustomer.body?.savedKyc).toBeUndefined();
      expect(JSON.stringify(accountantCustomer.body)).not.toContain('ABCDE1234F');
      evidence.steps.kyc = {
        firstInspection: kycInspection1,
        rejection: 'PAN image unreadable, resubmit clear copy',
        verifiedInspection: kycInspection2,
        status: 'verified',
        redactedForAccountant: true,
      };

      // ---------- 7) Dispatcher assigns new driver; driver first login + accept ----------
      await dispatcher.page.goto('/admin/dispatch', { waitUntil: 'domcontentloaded' });
      await expect(dispatcher.page.locator('main')).toBeVisible({ timeout: 20_000 });
      await dispatcher.page.locator('input[placeholder^="Search by Booking"]').fill(bookingNumber);
      const dispatchCard = dispatcher.page.locator('article', { hasText: bookingNumber }).first();
      await expect(dispatchCard).toBeVisible({ timeout: 20_000 });
      await dispatchCard.getByRole('button', { name: 'Assign', exact: true }).click();
      const assignDrawer = dispatcher.page
        .getByRole('dialog')
        .filter({ hasText: /Assign driver|Only available/i })
        .first();
      await expect(assignDrawer).toBeVisible({ timeout: 10_000 });
      const driverRow = assignDrawer.locator('li', { hasText: driverName }).first();
      await expect(driverRow).toBeVisible({ timeout: 15_000 });
      const dispatchWait = dispatcher.page.waitForResponse(
        (r) => r.url().includes(`/bookings/${bookingId}/assign`) && r.request().method() === 'PATCH',
        { timeout: 20_000 },
      );
      await driverRow.getByRole('button', { name: 'Assign', exact: true }).click();
      const dispatchRes = await dispatchWait;
      expect(dispatchRes.status(), await dispatchRes.text().catch(() => '')).toBeLessThan(400);
      await expect(assignDrawer).toBeHidden({ timeout: 15_000 });
      currentBooking = bodyData<any>((await apiGet(request, ownerToken, `/bookings/${bookingId}`)).body);
      expect(String(currentBooking.driverId)).toBe(driverId);
      expect(currentBooking.status).toBe('Driver Assigned');

      // New driver: temp password → forced password change → sign in again → UI accept.
      const newDriverCtx = await newPage(browser);
      contexts.push(newDriverCtx.context);
      const dp = newDriverCtx.page;
      await dp.goto('/login', { waitUntil: 'domcontentloaded' });
      await dp.locator('#email').fill(driverLoginEmail);
      await dp.locator('#password').fill(tempPassword);
      await dp.getByRole('button', { name: /sign in/i }).click();
      await expect(dp.locator('#new-password')).toBeVisible({ timeout: 20_000 });
      await dp.locator('#new-password').fill(driverPassword);
      await dp.locator('#confirm-password').fill(driverPassword);
      await dp.getByRole('button', { name: /Save New Password/i }).click();
      await expect(dp.getByText('Password Updated Successfully!')).toBeVisible({ timeout: 15_000 });
      await dp.waitForURL(/\/login\?changed=true/, { timeout: 20_000 });
      await dp.locator('#email').fill(driverLoginEmail);
      await dp.locator('#password').fill(driverPassword);
      await dp.getByRole('button', { name: /sign in/i }).click();
      await dp.waitForURL(/\/driver\/duty/, { timeout: 25_000 });
      await expect(dp.locator('main')).toBeVisible({ timeout: 20_000 });
      await dp.waitForTimeout(900);
      const driverLoginApi = await apiPost(request, undefined, '/auth/login', {
        email: driverLoginEmail,
        password: driverPassword,
      });
      expect(driverLoginApi.status).toBe(200);
      driverToken = String(driverLoginApi.body?.accessToken || '');
      expect(driverToken).toBeTruthy();
      const driverMe = await apiGet(request, driverToken, '/drivers/me');
      expect(driverMe.body?._id).toBe(driverId);

      await dp.goto('/driver/dispatch', { waitUntil: 'domcontentloaded' });
      await expect(dp.locator('main')).toBeVisible({ timeout: 20_000 });
      const driverCard = dp.locator('div.rounded-xl', { hasText: bookingNumber }).first();
      await expect(driverCard).toBeVisible({ timeout: 20_000 });
      const ackWait = dp.waitForResponse(
        (r) =>
          /\/rides\/[^/]+\/action|\/bookings\/[^/]+\/transition/.test(r.url()) &&
          r.request().method() === 'POST',
        { timeout: 20_000 },
      );
      await driverCard.getByRole('button', { name: /Acknowledge Shift/i }).click();
      expect((await ackWait).status()).toBeLessThan(400);
      await expect(dp.getByText(/Shift acknowledged|Acknowledged/i).first()).toBeVisible({ timeout: 15_000 });
      currentBooking = bodyData<any>((await apiGet(request, ownerToken, `/bookings/${bookingId}`)).body);
      expect(currentBooking.status).toBe('Driver Accepted');

      const arrived = await apiPost(request, dispatcherToken, `/bookings/${bookingId}/transition`, {
        to: 'Driver Arrived',
        clientActionId: `e2e-core-arrived-${tag}`,
      });
      expect(arrived.status, JSON.stringify(arrived.body).slice(0, 300)).toBeLessThan(400);
      evidence.steps.dispatchDriver = {
        bookingStatus: 'Driver Arrived',
        driverId,
        firstPasswordChange: true,
        shiftAccepted: true,
      };

      // ---------- 8) Partial finance, overpayment guard, deposit, return gates ----------
      const partialPayment = await apiPost(request, accountantToken, '/payments', {
        bookingId,
        amount: 500,
        method: 'UPI',
        idempotencyKey: `e2e-core-pay1-${tag}`,
      });
      expect(partialPayment.status, JSON.stringify(partialPayment.body).slice(0, 400)).toBe(201);
      const payment1 = partialPayment.body;
      expect(payment1.paymentNumber).toMatch(/^PAY-/);
      const overpay = await apiPost(request, accountantToken, '/payments', {
        bookingId,
        amount: originalTotal + 500,
        method: 'UPI',
        idempotencyKey: `e2e-core-overpay-${tag}`,
      });
      expect(overpay.status).toBe(400);
      expect(String(overpay.body?.message || '')).toMatch(/exceeds balance/i);
      const hold = await apiPost(request, accountantToken, `/bookings/${bookingId}/deposit`, {
        action: 'hold',
        amount: 2000,
        notes: 'E2E Core deposit hold',
      });
      expect(hold.status).toBeLessThan(400);
      currentBooking = bodyData<any>((await apiGet(request, ownerToken, `/bookings/${bookingId}`)).body);
      expect(currentBooking.depositStatus).toBe('held');
      expect(Number(currentBooking.depositAmount)).toBe(2000);
      const release = await apiPost(request, accountantToken, `/bookings/${bookingId}/deposit`, {
        action: 'release',
        notes: 'E2E Core deposit release',
      });
      expect(release.status).toBeLessThan(400);
      currentBooking = bodyData<any>((await apiGet(request, ownerToken, `/bookings/${bookingId}`)).body);
      expect(currentBooking.depositStatus).toBe('released');
      const deposits = await apiGet(request, accountantToken, `/bookings/${bookingId}/deposits`);
      expect(deposits.status).toBe(200);
      expect((Array.isArray(deposits.body) ? deposits.body : deposits.body?.data ?? []).length).toBeGreaterThanOrEqual(2);
      evidence.steps.partialFinance = {
        paymentNumber: payment1.paymentNumber,
        overpayRejected: true,
        depositHeldAndReleased: true,
      };

      // ---------- 9) Pickup QR, inspection, maker-checker, damage claim ----------
      const returnBeforePickup = await apiPost(request, ownerToken, '/bookings/qr-verify', {
        qrPassCode: returnToken,
        purpose: 'return',
      });
      expect(returnBeforePickup.status).toBe(400);
      expect(String(returnBeforePickup.body?.message || '')).toMatch(/pickup handover/i);
      const badPickupQr = await apiPost(request, ownerToken, '/bookings/qr-verify', {
        qrPassCode: 'PU-WRONG-CODE',
        purpose: 'pickup',
      });
      expect([400, 404]).toContain(badPickupQr.status);
      const goodPickupQr = await apiPost(request, ownerToken, '/bookings/qr-verify', {
        qrPassCode: pickupToken,
        purpose: 'pickup',
      });
      expect(goodPickupQr.status, JSON.stringify(goodPickupQr.body).slice(0, 300)).toBeLessThan(400);
      currentBooking = bodyData<any>((await apiGet(request, ownerToken, `/bookings/${bookingId}`)).body);
      expect(currentBooking.qrPickupVerifiedAt || currentBooking.pickupHandover?.qrVerifiedAt).toBeTruthy();

      const pickupSubmit = await apiPost(request, ownerToken, '/inspections/staff', {
        bookingId,
        type: 'pickup',
        checklist: inspectionChecklist(1250, 85),
        meterReading: 1250,
        meterUnit: 'km',
        fuelLevel: 85,
        notes: 'E2E Core pickup inspection',
        damage: [{ description: 'Rear bumper scratch', charge: 500 }],
      });
      expect([200, 201], JSON.stringify(pickupSubmit.body).slice(0, 400)).toContain(pickupSubmit.status);
      const pickupInspection = pickupSubmit.body;
      const pickupInspectionId = String(pickupInspection._id || '');
      expect(pickupInspectionId).toBeTruthy();
      expect(pickupInspection.status).toBe('submitted');
      expect(Number(pickupInspection.damageClaim?.amount)).toBe(500);
      const selfApprovePickup = await apiPost(request, ownerToken, `/inspections/${pickupInspectionId}/approve`, {});
      expect(selfApprovePickup.status).toBe(400);
      expect(String(selfApprovePickup.body?.message || '')).toMatch(/reason/i);
      const approvePickup = await apiPost(request, bookingAgentToken, `/inspections/${pickupInspectionId}/approve`, {});
      expect([200, 201], JSON.stringify(approvePickup.body).slice(0, 400)).toContain(approvePickup.status);
      expect(approvePickup.body?.status).toBe('approved');
      currentBooking = bodyData<any>((await apiGet(request, ownerToken, `/bookings/${bookingId}`)).body);
      expect(currentBooking.pickupHandover?.status).toBe('approved');
      expect(['Ride Started', 'Ride In Progress']).toContain(currentBooking.status);
      const vehicleAfterPickup = await apiGet(request, ownerToken, `/vehicles/${vehicleId}`);
      expect(Number(vehicleAfterPickup.body?.currentKm)).toBe(1250);

      const toInProgress = await apiPost(request, ownerToken, `/bookings/${bookingId}/transition`, {
        to: 'Ride In Progress',
        clientActionId: `e2e-core-inprogress-${tag}`,
      });
      expect(toInProgress.status, JSON.stringify(toInProgress.body).slice(0, 300)).toBeLessThan(400);

      // Damage claim: proposer cannot approve own claim; a different staff member approves.
      const selfClaim = await apiPost(request, ownerToken, `/inspections/${pickupInspectionId}/damage-claim/approve`, {});
      expect(selfClaim.status).toBe(403);
      const approveClaim = await apiPost(request, bookingAgentToken, `/inspections/${pickupInspectionId}/damage-claim/approve`, {});
      expect([200, 201], JSON.stringify(approveClaim.body).slice(0, 400)).toContain(approveClaim.status);
      const claimStatus = approveClaim.body?.status || approveClaim.body?.damageClaim?.status;
      expect(claimStatus).toBe('billed');
      currentBooking = bodyData<any>((await apiGet(request, ownerToken, `/bookings/${bookingId}`)).body);
      const totalWithDamage = Number(currentBooking.pricingSnapshot?.total || 0);
      expect(totalWithDamage).toBeCloseTo(originalTotal + 500, 2);
      expect(currentBooking.damageCharges?.status).toBe('billed');
      evidence.steps.pickupDamage = {
        pickupInspectionId,
        qrVerified: true,
        pickupApprovedBySecondStaff: true,
        selfApprovalRejected: true,
        damageClaimApproved: 500,
        totalWithDamage,
      };

      // Return submission must be blocked until the remaining balance is settled.
      const blockedReturn = await apiPost(request, driverToken, '/drivers/me/return-inspection', {
        bookingId,
        checklist: inspectionChecklist(1450, 75),
        meterReading: 1450,
        meterUnit: 'km',
        fuelLevel: 75,
        notes: 'E2E Core return inspection',
        damage: [],
      });
      expect(blockedReturn.status).toBe(400);
      expect(String(blockedReturn.body?.message || '')).toMatch(/balance must be settled/i);

      const remaining = Number(currentBooking.paymentSummary?.balance || 0);
      expect(remaining).toBeGreaterThan(0);
      const finalPayment = await apiPost(request, accountantToken, '/payments', {
        bookingId,
        amount: remaining,
        method: 'UPI',
        idempotencyKey: `e2e-core-pay2-${tag}`,
      });
      expect(finalPayment.status, JSON.stringify(finalPayment.body).slice(0, 400)).toBe(201);
      const payment2 = finalPayment.body;
      currentBooking = bodyData<any>((await apiGet(request, ownerToken, `/bookings/${bookingId}`)).body);
      expect(Number(currentBooking.paymentSummary?.paid)).toBeCloseTo(totalWithDamage, 2);
      expect(Number(currentBooking.paymentSummary?.balance)).toBe(0);

      const goodReturnQr = await apiPost(request, ownerToken, '/bookings/qr-verify', {
        qrPassCode: returnToken,
        purpose: 'return',
      });
      expect(goodReturnQr.status, JSON.stringify(goodReturnQr.body).slice(0, 300)).toBeLessThan(400);
      const driverReturn = await apiPost(request, driverToken, '/drivers/me/return-inspection', {
        bookingId,
        checklist: inspectionChecklist(1450, 75),
        meterReading: 1450,
        meterUnit: 'km',
        fuelLevel: 75,
        notes: 'E2E Core return inspection',
        damage: [],
      });
      expect([200, 201], JSON.stringify(driverReturn.body).slice(0, 400)).toContain(driverReturn.status);
      const returnInspectionId = String(driverReturn.body?._id || '');
      expect(returnInspectionId).toBeTruthy();
      expect(driverReturn.body?.status).toBe('submitted');
      currentBooking = bodyData<any>((await apiGet(request, ownerToken, `/bookings/${bookingId}`)).body);
      expect(currentBooking.returnHandover?.status).toBe('submitted');

      // Completion cannot happen before return is approved.
      const earlyComplete = await apiPost(request, ownerToken, `/bookings/${bookingId}/transition`, {
        to: 'Completed',
        clientActionId: `e2e-core-earlycomplete-${tag}`,
      });
      expect(earlyComplete.status).toBe(400);
      evidence.steps.returnGates = {
        returnBeforePaymentBlocked: true,
        returnBeforePickupBlocked: true,
        earlyCompletionBlocked: true,
        returnInspectionId,
      };

      // Invoice generated after full settlement (includes the approved damage line).
      const invoiceRes = await apiPost(request, accountantToken, `/invoices/from-booking/${bookingId}`, {});
      expect([200, 201], JSON.stringify(invoiceRes.body).slice(0, 400)).toContain(invoiceRes.status);
      const invoice = bodyData<any>(invoiceRes.body);
      const invoiceId = String(invoice?._id || '');
      const invoiceNumber = String(invoice?.invoiceNumber || '');
      expect(invoiceId).toBeTruthy();
      expect(invoiceNumber).toBeTruthy();
      expect(Number(invoice.total)).toBeCloseTo(totalWithDamage, 2);
      expect(invoice.status).toBe('Paid');
      const invoiceLines = invoice.lineItems || [];
      expect(
        invoiceLines.some((line: any) => /damage/i.test(String(line.label || '')) || line.kind === 'damage'),
        'invoice includes approved damage recovery line',
      ).toBe(true);

      // Return inspection maker-checker approval completes the booking.
      const approveReturn = await apiPost(request, bookingAgentToken, `/inspections/${returnInspectionId}/approve`, {});
      expect([200, 201], JSON.stringify(approveReturn.body).slice(0, 400)).toContain(approveReturn.status);
      expect(approveReturn.body?.status).toBe('approved');
      currentBooking = bodyData<any>((await apiGet(request, ownerToken, `/bookings/${bookingId}`)).body);
      expect(currentBooking.status).toBe('Completed');
      expect(currentBooking.completedAt).toBeTruthy();
      expect(currentBooking.returnHandover?.status).toBe('approved');
      const vehicleAfter = await apiGet(request, ownerToken, `/vehicles/${vehicleId}`);
      expect(Number(vehicleAfter.body?.currentKm)).toBe(1450);
      const driverAfter = await apiGet(request, ownerToken, `/drivers/${driverId}`);
      expect(['Available', 'Off Duty'].includes(String(vehicleAfter.body?.status))).toBe(true);
      evidence.steps.completion = {
        bookingStatus: 'Completed',
        completedAt: currentBooking.completedAt,
        vehicleKm: Number(vehicleAfter.body?.currentKm),
        vehicleStatus: vehicleAfter.body?.status,
        driverStatus: driverAfter.body?.status,
      };

      // Credit note after completed invoice.
      const creditNote = await apiPost(request, accountantToken, `/invoices/${invoiceId}/credit-note`, {
        amount: 100,
        reason: 'E2E Core goodwill adjustment',
      });
      expect([200, 201], JSON.stringify(creditNote.body).slice(0, 400)).toContain(creditNote.status);
      expect(creditNote.body?.creditNoteNumber).toMatch(/^CN-/);
      expect(Number(creditNote.body?.amount)).toBe(100);
      const creditNotes = await apiGet(request, accountantToken, `/credit-notes?invoiceId=${invoiceId}`);
      expect(creditNotes.status).toBe(200);
      expect(
        (Array.isArray(creditNotes.body) ? creditNotes.body : creditNotes.body?.data ?? []).some(
          (c: any) => c.creditNoteNumber === creditNote.body.creditNoteNumber,
        ),
      ).toBe(true);
      evidence.steps.invoice = {
        invoiceId,
        invoiceNumber,
        invoiceTotal: invoice.total,
        invoiceStatus: invoice.status,
        payment1: payment1.paymentNumber,
        payment2: payment2.paymentNumber,
        creditNote: creditNote.body.creditNoteNumber,
        creditAmount: creditNote.body.amount,
      };

      // Evidence chain verifies across KYC/pickup/return inspection hashes.
      const evidenceChain = await apiGet(request, ownerToken, `/bookings/${bookingId}/evidence-chain`);
      expect(evidenceChain.status).toBe(200);
      expect(evidenceChain.body?.valid, JSON.stringify(evidenceChain.body).slice(0, 400)).toBe(true);
      const chainEntries: any[] = evidenceChain.body?.entries || [];
      const chainTypes = new Set(chainEntries.map((e) => String(e.type)));
      expect(chainEntries.length).toBeGreaterThanOrEqual(3);
      expect(chainTypes.has('kyc')).toBe(true);
      expect(chainTypes.has('pickup')).toBe(true);
      expect(chainTypes.has('return')).toBe(true);
      evidence.steps.evidenceChain = { entries: chainEntries.length, types: Array.from(chainTypes), valid: true };

      // Customer portal reflects final booking + invoice; staff lists show payment/invoice.
      await customerCtx.page.goto('/customer/bookings', { waitUntil: 'domcontentloaded' });
      await expect(customerCtx.page.locator('main')).toContainText(bookingNumber, { timeout: 20_000 });
      await customerCtx.page.goto('/customer/invoices', { waitUntil: 'domcontentloaded' });
      await expect(customerCtx.page.locator('main')).toContainText(invoiceNumber, { timeout: 20_000 });

      await accountant.page.goto('/admin/payments', { waitUntil: 'domcontentloaded' });
      await expect(accountant.page.locator('main')).toBeVisible({ timeout: 20_000 });
      await expect(accountant.page.locator('main')).toContainText(payment2.paymentNumber, { timeout: 20_000 });
      await accountant.page.goto('/admin/invoices', { waitUntil: 'domcontentloaded' });
      await expect(accountant.page.locator('main')).toBeVisible({ timeout: 20_000 });
      await expect(accountant.page.locator('main')).toContainText(invoiceNumber, { timeout: 20_000 });
      evidence.steps.customerPortalFinal = { bookingNumberVisible: true, invoiceNumberVisible: true };
      evidence.completedAt = new Date().toISOString();
    } finally {
      if (ownerToken && bookingId) {
        const current = await apiGet(request, ownerToken, `/bookings/${bookingId}`).catch(() => null);
        const status = bodyData<any>(current?.body || {})?.status;
        if (status && !['Completed', 'Cancelled', 'Refunded', 'No Show'].includes(status)) {
          await apiPost(request, ownerToken, `/bookings/${bookingId}/transition`, {
            to: 'Cancelled',
            reason: 'E2E Core lifecycle cleanup',
            clientActionId: `e2e-core-cleanup-${tag}`,
          }).catch(() => undefined);
        }
      }
      fs.mkdirSync('test-results', { recursive: true });
      fs.writeFileSync('test-results/core-lifecycle-evidence.json', JSON.stringify(evidence, null, 2));
      await Promise.all(contexts.map((c) => c.close().catch(() => undefined)));
    }
  });

  test('finance lifecycle: refund maker-checker, execution, reconciliation, exports and accounting gates', async ({ request }) => {
    test.setTimeout(300_000);
    const tag = uniqueToken('corefin').replace(/[^a-z0-9]/gi, '').slice(-8);
    const owner = await loginAs(request, 'tenant');
    const accountant = await loginAs(request, 'accountant');
    const fleet = await loginAs(request, 'fleet');
    const evidence: any = { startedAt: new Date().toISOString(), tag, steps: {} };
    let bookingId = '';
    let customerId = '';

    try {
      const branches = await apiGet(request, owner.token, '/branches');
      const branchRows = Array.isArray(branches.body) ? branches.body : branches.body?.data ?? [];
      const hsr = branchRows.find((b) => /HSR/i.test(String(b.name))) ?? branchRows[0];
      const branchId = String(hsr._id);
      const customerRes = await apiPost(request, owner.token, '/customers', {
        name: `E2E Core Finance ${tag}`,
        phone: randomPhone(),
        email: `e2e.core.fin.${tag}@example.com`,
        branchId,
      });
      expect(customerRes.status).toBe(201);
      customerId = String(bodyData(customerRes.body)?._id || '');
      expect(customerId).toBeTruthy();

      const packages = await apiGet(request, owner.token, `/packages?branchId=${branchId}`);
      const packageRows: any[] = Array.isArray(packages.body) ? packages.body : packages.body?.data ?? [];
      const pkg = packageRows.find((p) => /Sedan/i.test(String(p.vehicleCategory || ''))) ?? packageRows[0];
      expect(pkg?._id).toBeTruthy();
      const scheduledAt = new Date(Date.now() + 60 * 86_400_000).toISOString();
      const created = await apiPost(request, owner.token, '/bookings', {
        bookingType: 'one-way',
        branchId,
        customerId,
        assetClass: 'car',
        packageId: String(pkg._id),
        withDriver: true,
        scheduledAt,
        trip: { pickup: 'Bengaluru', drop: 'Mysuru' },
      });
      expect([200, 201], JSON.stringify(created.body).slice(0, 400)).toContain(created.status);
      bookingId = String(bodyData(created.body)?._id || '');
      expect(bookingId).toBeTruthy();
      const total = Number(bodyData(created.body)?.pricingSnapshot?.total || 0);
      expect(total).toBeGreaterThan(500);

      const paidRes = await apiPost(request, owner.token, '/payments', {
        bookingId,
        amount: 500,
        method: 'Online gateway',
        provider: 'razorpay',
        providerReference: `pay_e2e_core_${tag}`,
        idempotencyKey: `e2e-core-fin-pay-${tag}`,
      });
      expect(paidRes.status, JSON.stringify(paidRes.body).slice(0, 400)).toBe(201);
      const payment = paidRes.body;
      expect(payment.status).toBe('Paid');
      const paymentId = String(payment._id);

      const refundReq = await apiPost(request, owner.token, `/payments/${paymentId}/refund`, {
        amount: 150,
        reason: 'E2E Core refund lifecycle',
        idempotencyKey: `e2e-core-refund-${tag}`,
      });
      expect(refundReq.status, JSON.stringify(refundReq.body).slice(0, 400)).toBe(201);
      const refundId = String(refundReq.body?._id || '');
      expect(refundReq.body?.status).toBe('PendingApproval');
      const selfApprove = await apiPost(request, owner.token, `/refunds/${refundId}/approve`, {});
      expect(selfApprove.status).toBe(403);
      const approve = await apiPost(request, accountant.token, `/refunds/${refundId}/approve`, {});
      expect([200, 201], JSON.stringify(approve.body).slice(0, 400)).toContain(approve.status);
      const execute = await apiPost(request, accountant.token, `/refunds/${refundId}/execute`, {});
      expect([200, 201], JSON.stringify(execute.body).slice(0, 500)).toContain(execute.status);
      const executed = execute.body?.request ?? execute.body;
      expect(executed?.status).toBe('Completed');
      expect(String(executed?.providerRefundId || '')).toMatch(/^rfnd_sim_/);
      const replay = await apiPost(request, accountant.token, `/refunds/${refundId}/execute`, {});
      expect([200, 201]).toContain(replay.status);
      expect(String((replay.body?.request ?? replay.body)?.providerRefundId || '')).toBe(
        String(executed.providerRefundId),
      );
      const paymentAfter = await apiGet(request, owner.token, `/payments/${paymentId}`);
      expect(Number(paymentAfter.body?.refundedAmount || 0)).toBe(150);
      evidence.steps.refund = {
        paymentId,
        refundId,
        amount: 150,
        selfApproveRejected: true,
        status: 'Completed',
        providerRefundId: executed.providerRefundId,
      };

      const reconciliation = await apiGet(request, accountant.token, '/payments/reconciliation');
      expect(reconciliation.status).toBe(200);
      const reconRuns = await apiGet(request, accountant.token, '/payments/reconciliation/runs?limit=5');
      expect(reconRuns.status).toBe(200);
      const reconcile = await apiPost(request, accountant.token, `/payments/reconcile/${bookingId}`, {});
      expect(reconcile.status).toBeLessThan(400);
      const exportRes = await apiGet(request, accountant.token, '/accounting-export?range=all');
      expect(exportRes.status).toBe(200);
      const gstRes = await apiGet(request, accountant.token, '/gst/summary?month=all');
      expect(gstRes.status).toBe(200);
      const creditList = await apiGet(request, accountant.token, '/credit-notes');
      expect(creditList.status).toBe(200);
      evidence.steps.reconciliation = { reconciliation: 200, runs: 200, bookingReconcile: true, exports: true };

      // Finance / role fences while working on the same booking.
      expect((await apiGet(request, fleet.token, '/payments?limit=1')).status).toBe(403);
      expect((await apiGet(request, accountant.token, '/vehicles?limit=1')).status).toBe(403);
      expect((await apiGet(request, owner.token, `/bookings/${bookingId}`)).body?.paymentSummary).toBeTruthy();

      const cancelled = await apiPost(request, owner.token, `/bookings/${bookingId}/transition`, {
        to: 'Cancelled',
        reason: 'E2E Core finance cleanup',
        clientActionId: `e2e-core-fin-cancel-${tag}`,
      });
      expect(cancelled.status, JSON.stringify(cancelled.body).slice(0, 400)).toBeLessThan(400);
      const afterCancel = bodyData<any>((await apiGet(request, owner.token, `/bookings/${bookingId}`)).body);
      expect(afterCancel.status).toBe('Cancelled');
      expect(afterCancel.cancellation?.reason).toContain('E2E Core');
      evidence.steps.cancelled = { status: afterCancel.status, refundDue: afterCancel.cancellation?.refundDue };
      evidence.completedAt = new Date().toISOString();
    } finally {
      if (bookingId) {
        const current = await apiGet(request, owner.token, `/bookings/${bookingId}`).catch(() => null);
        const status = bodyData<any>(current?.body || {})?.status;
        if (status && !['Cancelled', 'Completed', 'Refunded', 'No Show'].includes(status)) {
          await apiPost(request, owner.token, `/bookings/${bookingId}/transition`, {
            to: 'Cancelled',
            reason: 'E2E Core finance cleanup',
            clientActionId: `e2e-core-fin-cleanup-${tag}`,
          }).catch(() => undefined);
        }
      }
      fs.mkdirSync('test-results', { recursive: true });
      fs.writeFileSync('test-results/core-finance-evidence.json', JSON.stringify(evidence, null, 2));
    }
  });
});
