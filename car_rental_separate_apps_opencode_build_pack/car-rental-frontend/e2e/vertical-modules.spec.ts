import { test, expect, type APIRequestContext, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { apiDelete, apiGet, apiPatch, apiPost, loginAs, randomPhone } from './helpers';

test.describe.configure({ timeout: 300_000 });

const SHOT_DIR = path.resolve(process.cwd(), 'test-results', 'vertical-modules');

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

test.describe('Phase 9 — Vertical modules (corporate billing, tour itinerary, events checklist)', () => {
  test('tour itinerary builder + display, wedding/events checklist workflow and corporate monthly consolidated invoice — end to end', async ({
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
    const businessName = `P9 Vertical Modules Rentals ${suffix}`;
    const adminEmail = `e2e.p9vertical.${suffix}@example.com`;
    const adminPassword = 'VedaOwner#2026!';
    let tenantId = '';
    let companyId = '';
    let cleanupReport: any = null;

    try {
      // ---------- Temporary workspace ----------
      const created = await apiPost(request, platform.token, '/superadmin/tenants', {
        name: businessName,
        adminEmail,
        adminName: 'P9 Vertical Owner',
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

      const future = new Date(Date.now() + 2 * 365 * 86400000).toISOString();
      const vehicleInputs = [1, 2, 3, 4].map((index) => ({
        registrationNumber: `TS09P9CAR${index}`,
        assetClass: 'car',
        model: index % 2 === 0 ? 'Dzire' : 'Amaze',
        make: index % 2 === 0 ? 'Maruti' : 'Honda',
        fuelType: 'Petrol',
        seats: 5,
        pricePerDay: 2400,
        compliance: {
          rc: { number: `RC-P9-${index}`, validTo: future },
          insurance: { number: `INS-P9-${index}`, validTo: future },
          puc: { number: `PUC-P9-${index}`, validTo: future },
        },
      }));
      const complete = await apiPost(request, ownerToken, '/onboarding/complete', {
        business: { companyName: businessName, city: 'Hyderabad', state: 'Telangana' },
        branch: { name: 'Vertical Hub', code: 'VER-01', city: 'Hyderabad' },
        enabledAssetClasses: ['car'],
        rentalModels: ['corporate', 'wedding', 'tourPackage'],
        offerings: [
          {
            rentalModel: 'corporate',
            enabled: true,
            assetClasses: ['car'],
            tripTypes: ['corporate-daily', 'monthly-billing'],
            defaults: { rateUnit: 'day', minUnits: 1, includedKm: 80, deposit: 0, driverIncluded: true },
          },
          {
            rentalModel: 'wedding',
            enabled: true,
            assetClasses: ['car'],
            tripTypes: ['event'],
            defaults: { rateUnit: 'day', minUnits: 1, includedKm: 80, deposit: 0, driverIncluded: true },
          },
          {
            rentalModel: 'tourPackage',
            enabled: true,
            assetClasses: ['car'],
            tripTypes: ['tour'],
            defaults: { rateUnit: 'day', minUnits: 1, includedKm: 80, deposit: 0, driverIncluded: true },
          },
        ],
        vehicles: vehicleInputs,
      });
      expect(complete.status, JSON.stringify(complete.body).slice(0, 700)).toBeLessThan(300);

      const branchId = String(listOf((await apiGet(request, ownerToken, '/branches')).body)[0]?._id || '');
      expect(branchId).toBeTruthy();
      const vehiclesRaw = listOf((await apiGet(request, ownerToken, '/vehicles?limit=50')).body);
      const vehicleIdFor = (reg: string) => {
        const row = vehiclesRaw.find((v: any) => v.registrationNumber === reg);
        expect(row, `vehicle ${reg} exists`).toBeTruthy();
        return String(row._id);
      };

      const customerRes = await apiPost(request, ownerToken, '/customers', {
        name: 'Corporate Client Pvt Ltd',
        phone: randomPhone(),
      });
      expect(customerRes.status, JSON.stringify(customerRes.body).slice(0, 300)).toBeLessThan(300);
      const customerId = String(customerRes.body?._id || '');
      expect(customerId).toBeTruthy();

      // Packages for predictable booking totals.
      const createPackage = async (payload: Record<string, any>) => {
        const res = await apiPost(request, ownerToken, '/packages', payload);
        expect(res.status, JSON.stringify(res.body).slice(0, 500)).toBe(201);
        return String(res.body._id);
      };
      const corporatePkgId = await createPackage({
        name: 'Corporate Daily Plan',
        vehicleCategory: 'Sedan',
        assetClass: 'car',
        rentalModel: 'corporate',
        tripType: 'Corporate Daily',
        hours: 8,
        km: 80,
        basePrice: 5000,
        extraKmRate: 20,
        extraHourRate: 200,
        driverAllowance: 0,
        driverPerDay: 0,
      });
      const weddingPkgId = await createPackage({
        name: 'Wedding Sedan Plan',
        vehicleCategory: 'Sedan',
        assetClass: 'car',
        rentalModel: 'wedding',
        tripType: 'Wedding & Events',
        hours: 8,
        km: 80,
        basePrice: 15000,
        extraKmRate: 25,
        extraHourRate: 300,
        driverAllowance: 0,
        driverPerDay: 0,
      });
      const tourPkgId = await createPackage({
        name: 'Tour Two Day Plan',
        vehicleCategory: 'Sedan',
        assetClass: 'car',
        rentalModel: 'tourPackage',
        tripType: 'Tour Package',
        hours: 8,
        km: 80,
        basePrice: 12000,
        extraKmRate: 22,
        extraHourRate: 250,
        driverAllowance: 0,
        driverPerDay: 0,
      });

      // Schedule all vertical bookings in the same future month so the billing period is deterministic.
      const now = new Date();
      const nextMonthStart = Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 2, 4, 30);
      const periodDate = new Date(nextMonthStart);
      const period = `${periodDate.getUTCFullYear()}-${String(periodDate.getUTCMonth() + 1).padStart(2, '0')}`;
      const scheduledAt = (dayOffset: number) =>
        new Date(nextMonthStart + dayOffset * 86400000).toISOString();

      const createBooking = async (payload: Record<string, any>) => {
        const res = await apiPost(request, ownerToken, '/bookings', payload);
        expect(res.status, JSON.stringify(res.body).slice(0, 900)).toBeLessThan(300);
        return res.body;
      };

      const corporate1 = await createBooking({
        branchId,
        customerId,
        vehicleId: vehicleIdFor('TS09P9CAR1'),
        packageId: corporatePkgId,
        bookingType: 'one-way',
        assetClass: 'car',
        rentalModel: 'corporate',
        tripType: 'corporate-daily',
        trip: {
          pickup: 'Hitec City',
          drop: 'Gachibowli',
          poNumber: 'PO-2026-100',
          costCentre: 'ENG-OPS',
        },
        scheduledAt: scheduledAt(0),
        estimatedKm: 80,
        estimatedHours: 8,
        withDriver: true,
      });
      const corporate2 = await createBooking({
        branchId,
        customerId,
        vehicleId: vehicleIdFor('TS09P9CAR2'),
        packageId: corporatePkgId,
        bookingType: 'one-way',
        assetClass: 'car',
        rentalModel: 'corporate',
        tripType: 'corporate-daily',
        trip: {
          pickup: 'Secunderabad',
          drop: 'Banjara Hills',
          poNumber: 'PO-2026-101',
          costCentre: 'FIN-OPS',
        },
        scheduledAt: scheduledAt(1),
        estimatedKm: 80,
        estimatedHours: 8,
        withDriver: true,
      });
      const weddingBooking = await createBooking({
        branchId,
        customerId,
        vehicleId: vehicleIdFor('TS09P9CAR3'),
        packageId: weddingPkgId,
        bookingType: 'one-way',
        assetClass: 'car',
        rentalModel: 'wedding',
        tripType: 'event',
        trip: {
          pickup: 'Hitec City',
          drop: 'HITEX Exhibition Centre',
          eventVenue: 'HITEX Exhibition Centre',
          guestCount: 250,
        },
        scheduledAt: scheduledAt(2),
        estimatedKm: 80,
        estimatedHours: 8,
        withDriver: true,
      });
      const tourBooking = await createBooking({
        branchId,
        customerId,
        vehicleId: vehicleIdFor('TS09P9CAR4'),
        packageId: tourPkgId,
        bookingType: 'one-way',
        assetClass: 'car',
        rentalModel: 'tourPackage',
        tripType: 'tour',
        trip: {
          pickup: 'Hyderabad',
          drop: 'Warangal',
          itineraryDays: [
            { day: 9, title: '  Hyderabad city tour ', location: 'Charminar', description: 'Heritage walk and lunch' },
            { title: 'Warangal forts', description: 'Fort visit and evening return' },
          ],
        },
        scheduledAt: scheduledAt(3),
        estimatedKm: 80,
        estimatedHours: 8,
        withDriver: true,
      });

      const corporate1Total = Math.round(Number(corporate1.pricingSnapshot?.total || 0) * 100) / 100;
      const corporate2Total = Math.round(Number(corporate2.pricingSnapshot?.total || 0) * 100) / 100;
      const corporateUnbilledTotal = Math.round((corporate1Total + corporate2Total) * 100) / 100;
      expect(corporateUnbilledTotal).toBeGreaterThan(0);

      // ---------- API proofs ----------
      // Event booking is seeded with the default checklist; corporate bookings reject the checklist workflow.
      const eventChecklist = await apiGet(request, ownerToken, `/bookings/${weddingBooking._id}/event-checklist`);
      expect(eventChecklist.status).toBe(200);
      expect(eventChecklist.body.items).toHaveLength(6);
      expect(eventChecklist.body.progress).toEqual({ total: 6, done: 0, percent: 0 });
      const checklistOnCorporate = await apiGet(
        request,
        ownerToken,
        `/bookings/${corporate1._id}/event-checklist`,
      );
      expect(checklistOnCorporate.status).toBe(400);
      expect(String(checklistOnCorporate.body?.message || '')).toMatch(/Wedding & events/);

      // Structured itinerary sanitised + derived summary.
      expect(tourBooking.trip.itineraryDays).toEqual([
        { day: 1, title: 'Hyderabad city tour', location: 'Charminar', description: 'Heritage walk and lunch' },
        { day: 2, title: 'Warangal forts', description: 'Fort visit and evening return' },
      ]);
      expect(tourBooking.trip.itinerary).toContain('Day 1: Hyderabad city tour');

      // Corporate summary API: 2 unbilled bookings for the customer in this period.
      const summaryBefore = await apiGet(
        request,
        ownerToken,
        `/corporate-billing/summary?period=${encodeURIComponent(period)}`,
      );
      expect(summaryBefore.status, JSON.stringify(summaryBefore.body).slice(0, 500)).toBe(200);
      expect(summaryBefore.body.period).toBe(period);
      const customerRowBefore = summaryBefore.body.customers.find(
        (row: any) => row.customerId === customerId,
      );
      expect(customerRowBefore, JSON.stringify(summaryBefore.body.customers).slice(0, 500)).toBeTruthy();
      expect(customerRowBefore).toEqual(
        expect.objectContaining({
          customerName: 'Corporate Client Pvt Ltd',
          bookingCount: 2,
          unbilledCount: 2,
          billedCount: 0,
        }),
      );
      expect(customerRowBefore.unbilled.lineItems).toHaveLength(2);
      expect(customerRowBefore.unbilled.total).toBeCloseTo(corporateUnbilledTotal, 2);

      // ---------- Browser flows ----------
      await page.goto('/login');
      await page.locator('#email').fill(adminEmail);
      await page.locator('#password').fill(adminPassword);
      await page.getByRole('button', { name: /sign in/i }).click();
      await page.waitForURL(/\/admin\/dashboard/, { timeout: 30_000 });

      // 9.1 Tour itinerary builder (booking wizard UI)
      await page.goto('/admin/bookings/new');
      await expect(page.getByRole('list', { name: 'Booking steps' })).toBeVisible({ timeout: 20_000 });
      await page.getByRole('button', { name: 'Customer', exact: true }).click();
      await page
        .getByRole('listbox', { name: 'Customer' })
        .getByRole('button', { name: /Corporate Client Pvt Ltd/ })
        .click();
      await page.getByRole('button', { name: 'Continue' }).click();
      await expect(page.locator('#bw-rental-model')).toBeVisible({ timeout: 15_000 });
      await page.locator('#bw-rental-model').click();
      await page.getByRole('button', { name: 'Tour packages', exact: true }).click();
      const builder = page.getByTestId('itinerary-builder');
      await expect(builder).toBeVisible();
      await page.getByTestId('itinerary-add-day').click();
      await page.getByTestId('itinerary-add-day').click();
      await expect(page.getByTestId('itinerary-day-0')).toBeVisible();
      await expect(page.getByTestId('itinerary-day-1')).toBeVisible();
      await page.locator('#bw-itinerary-day-0-title').fill('Mysore Palace');
      await page.locator('#bw-itinerary-day-0-description').fill('Amba Vilas guided tour');
      await page.locator('#bw-itinerary-day-1-title').fill('Ooty hills');
      await page.getByRole('button', { name: 'Remove day 2' }).click();
      await expect(page.getByTestId('itinerary-day-1')).toHaveCount(0);
      await expect(page.locator('#bw-itinerary-day-0-title')).toHaveValue('Mysore Palace');
      await shot('01-itinerary-builder.png');

      // 9.2 Tour itinerary display on the saved booking
      await page.goto(`/admin/bookings/${tourBooking._id}`);
      const itineraryCard = page.getByTestId('tour-itinerary-card');
      await expect(itineraryCard).toBeVisible({ timeout: 20_000 });
      await expect(page.getByTestId('tour-itinerary-day-1')).toContainText('Hyderabad city tour');
      await expect(page.getByTestId('tour-itinerary-day-1')).toContainText('Charminar');
      await expect(page.getByTestId('tour-itinerary-day-1')).toContainText('Heritage walk and lunch');
      await expect(page.getByTestId('tour-itinerary-day-2')).toContainText('Warangal forts');
      await expect(page.getByTestId('tour-itinerary-day-2')).toContainText('Fort visit and evening return');
      await shot('02-tour-itinerary-booking.png');

      // 9.3 Wedding & events checklist on the booking detail page
      await page.goto(`/admin/bookings/${weddingBooking._id}`);
      const checklistPanel = page.getByTestId('event-checklist-panel');
      await expect(checklistPanel).toBeVisible({ timeout: 20_000 });
      await expect(checklistPanel).toContainText('HITEX Exhibition Centre');
      await expect(page.getByTestId('event-checklist-progress')).toContainText('0 of 6 done');
      const toggleWait = page.waitForResponse(
        (r) =>
          r.url().endsWith(`/api/v1/bookings/${weddingBooking._id}/event-checklist`) &&
          r.request().method() === 'PUT',
        { timeout: 20_000 },
      );
      await page.getByTestId('event-checklist-check-evt-1').click();
      expect((await toggleWait).status()).toBeLessThan(300);
      await expect(page.getByTestId('event-checklist-progress')).toContainText('1 of 6 done');

      await page.locator('#event-checklist-new').fill('Confirm firework timing');
      const addItemWait = page.waitForResponse(
        (r) =>
          r.url().endsWith(`/api/v1/bookings/${weddingBooking._id}/event-checklist`) &&
          r.request().method() === 'PUT',
        { timeout: 20_000 },
      );
      await page.getByTestId('event-checklist-add').click();
      expect((await addItemWait).status()).toBeLessThan(300);
      await expect(checklistPanel).toContainText('Confirm firework timing');
      await expect(page.getByTestId('event-checklist-progress')).toContainText('1 of 7 done');
      await shot('03-event-checklist.png');

      const checklistAfter = await apiGet(
        request,
        ownerToken,
        `/bookings/${weddingBooking._id}/event-checklist`,
      );
      expect(checklistAfter.status).toBe(200);
      expect(checklistAfter.body.progress).toEqual({ total: 7, done: 1, percent: 14 });
      const doneItem = checklistAfter.body.items.find((item: any) => item.id === 'evt-1');
      expect(doneItem).toEqual(expect.objectContaining({ label: 'Confirm event venue, date and timing', done: true }));
      expect(doneItem.doneBy).toBeTruthy();
      expect(doneItem.doneAt).toBeTruthy();
      expect(checklistAfter.body.items.some((item: any) => item.label === 'Confirm firework timing' && item.done === false)).toBe(true);

      // 9.4 Corporate monthly billing UI → consolidated GST invoice
      await page.goto('/admin/corporate-billing');
      await expect(page.getByRole('heading', { name: 'Corporate monthly billing' })).toBeVisible({
        timeout: 20_000,
      });
      await page.locator('#corp-billing-period').fill(period);
      const customerCard = page.getByTestId(`corporate-customer-${customerId}`);
      await expect(customerCard).toBeVisible({ timeout: 20_000 });
      await expect(customerCard).toContainText('Corporate Client Pvt Ltd');
      await expect(customerCard).toContainText('2 unbilled');
      await expect(customerCard).toContainText(corporate1.bookingNumber);
      await expect(customerCard).toContainText(corporate2.bookingNumber);
      await shot('04-corporate-billing-unbilled.png');

      const generateWait = page.waitForResponse(
        (r) => r.url().endsWith('/api/v1/corporate-billing/generate') && r.request().method() === 'POST',
        { timeout: 20_000 },
      );
      await page.getByTestId(`generate-corporate-invoice-${customerId}`).click();
      const generateRes = await generateWait;
      expect(generateRes.status(), JSON.stringify(await generateRes.text()).slice(0, 600)).toBeLessThan(300);
      const generated = await generateRes.json();
      expect(String(generated.invoiceNumber)).toMatch(new RegExp(`^CORP-${period.replace('-', '')}-`));
      const invoiceId = String(generated._id);
      expect(generated.invoiceKind).toBe('corporate_monthly');
      expect(generated.billingPeriod).toBe(period);
      expect(generated.bookingIds.sort()).toEqual([String(corporate1._id), String(corporate2._id)].sort());
      expect(generated.lineItems).toHaveLength(2);
      expect(Number(generated.total)).toBeCloseTo(corporateUnbilledTotal, 2);
      expect(Number(generated.balance)).toBeCloseTo(corporateUnbilledTotal, 2);

      await expect(customerCard).toContainText('Fully invoiced');
      const invoiceLink = page.getByTestId(`corporate-invoice-link-${invoiceId}`);
      await expect(invoiceLink).toBeVisible({ timeout: 15_000 });
      await expect(invoiceLink).toHaveText(String(generated.invoiceNumber));
      await expect(page.getByTestId(`generate-corporate-invoice-${customerId}`)).toBeDisabled();
      await shot('05-corporate-billing-generated.png');

      const summaryAfter = await apiGet(
        request,
        ownerToken,
        `/corporate-billing/summary?period=${encodeURIComponent(period)}`,
      );
      const rowAfter = summaryAfter.body.customers.find((row: any) => row.customerId === customerId);
      expect(rowAfter).toEqual(
        expect.objectContaining({ bookingCount: 2, unbilledCount: 0, billedCount: 2 }),
      );
      expect(rowAfter.invoices).toHaveLength(1);
      expect(rowAfter.billedTotal).toBeCloseTo(corporateUnbilledTotal, 2);

      // Repeating the generation for the same month is blocked (nothing double-billed).
      const repeat = await apiPost(request, ownerToken, '/corporate-billing/generate', {
        customerId,
        period,
      });
      expect(repeat.status).toBe(400);
      expect(String(repeat.body?.message || '')).toMatch(/already invoiced/);

      // Invoice detail shows the consolidated corporate statement and both bookings.
      await invoiceLink.click();
      await expect(page).toHaveURL(new RegExp(`/admin/invoices/${invoiceId}`));
      await expect(page.getByRole('heading', { name: String(generated.invoiceNumber) })).toBeVisible({
        timeout: 20_000,
      });
      await expect(page.getByText(`Corporate monthly invoice · ${period}`)).toBeVisible();
      await expect(page.locator('body')).toContainText(corporate1.bookingNumber);
      await expect(page.locator('body')).toContainText(corporate2.bookingNumber);
      await shot('06-corporate-invoice-detail.png');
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
