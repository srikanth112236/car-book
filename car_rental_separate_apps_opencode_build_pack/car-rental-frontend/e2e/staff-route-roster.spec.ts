import { test, expect, type APIRequestContext, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { apiDelete, apiGet, apiPatch, apiPost, loginAs, randomPhone } from './helpers';

test.describe.configure({ timeout: 300_000 });

const SHOT_DIR = path.resolve(process.cwd(), 'test-results', 'staff-route-roster');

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

function localDateTime(daysAhead: number, hour: number, minute = 0): string {
  const date = new Date();
  date.setDate(date.getDate() + daysAhead);
  date.setHours(hour, minute, 0, 0);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

test.describe('Phase 10 — Staff route roster UI', () => {
  test('admin builds staff route series with stops + manifest, assigns a vehicle, edits/pauses/resumes routes and generates trips from the roster', async ({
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
    const businessName = `P10 Staff Roster Rentals ${suffix}`;
    const adminEmail = `e2e.p10roster.${suffix}@example.com`;
    const adminPassword = 'VedaOwner#2026!';
    let tenantId = '';
    let companyId = '';
    let cleanupReport: any = null;

    try {
      // ---------- Temporary workspace ----------
      const created = await apiPost(request, platform.token, '/superadmin/tenants', {
        name: businessName,
        adminEmail,
        adminName: 'P10 Roster Owner',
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
      const complete = await apiPost(request, ownerToken, '/onboarding/complete', {
        business: { companyName: businessName, city: 'Hyderabad', state: 'Telangana' },
        branch: { name: 'Roster Hub', code: 'ROS-01', city: 'Hyderabad' },
        enabledAssetClasses: ['bus'],
        rentalModels: ['busStaff'],
        offerings: [
          {
            rentalModel: 'busStaff',
            enabled: true,
            assetClasses: ['bus'],
            tripTypes: ['staff-route'],
            defaults: { rateUnit: 'day', minUnits: 1, includedKm: 80, deposit: 0, driverIncluded: true },
          },
        ],
        vehicles: [
          {
            registrationNumber: 'TS09P10BUS1',
            assetClass: 'bus',
            model: 'Coach 40',
            make: 'Volvo',
            fuelType: 'Diesel',
            seats: 40,
            pricePerDay: 12000,
            compliance: {
              rc: { number: 'RC-P10-1', validTo: future },
              insurance: { number: 'INS-P10-1', validTo: future },
              puc: { number: 'PUC-P10-1', validTo: future },
            },
          },
        ],
      });
      expect(complete.status, JSON.stringify(complete.body).slice(0, 700)).toBeLessThan(300);

      const branchId = String(listOf((await apiGet(request, ownerToken, '/branches')).body)[0]?._id || '');
      const busVehicle = listOf((await apiGet(request, ownerToken, '/vehicles?limit=50')).body).find(
        (vehicle: any) => vehicle.registrationNumber === 'TS09P10BUS1',
      );
      const busVehicleId = String(busVehicle?._id || '');
      expect(branchId && busVehicleId).toBeTruthy();
      // Bus asset class also requires fitness, contract permit, speed governor and GPS papers for dispatch.
      for (const [type, number] of [
        ['fitness', 'FIT-P10-1'],
        ['permit_contract', 'PERMIT-P10-1'],
        ['speed_governor', 'GOV-P10-1'],
        ['gps', 'GPS-P10-1'],
      ]) {
        const docRes = await apiPost(request, ownerToken, `/vehicles/${busVehicleId}/compliance`, {
          type,
          number,
          validTo: future,
        });
        expect(docRes.status, JSON.stringify(docRes.body).slice(0, 300)).toBeLessThan(300);
      }

      const customerRes = await apiPost(request, ownerToken, '/customers', {
        name: 'Staff Route Client',
        phone: randomPhone(),
      });
      expect(customerRes.status, JSON.stringify(customerRes.body).slice(0, 300)).toBeLessThan(300);
      const customerId = String(customerRes.body?._id || '');
      expect(customerId).toBeTruthy();

      const packageRes = await apiPost(request, ownerToken, '/packages', {
        name: 'Staff Shift Bus Plan',
        vehicleCategory: 'Bus',
        assetClass: 'bus',
        rentalModel: 'busStaff',
        tripType: 'Staff Route',
        hours: 8,
        km: 80,
        basePrice: 7500,
        extraKmRate: 25,
        extraHourRate: 300,
        driverAllowance: 0,
        driverPerDay: 0,
      });
      expect(packageRes.status, JSON.stringify(packageRes.body).slice(0, 400)).toBe(201);

      // ---------- Owner signs in to the admin UI ----------
      await page.goto('/login');
      await page.locator('#email').fill(adminEmail);
      await page.locator('#password').fill(adminPassword);
      await page.getByRole('button', { name: /sign in/i }).click();
      await page.waitForURL(/\/admin\/dashboard/, { timeout: 30_000 });

      await page.goto('/admin/staff-routes');
      await expect(page.getByRole('heading', { name: 'Staff route roster' })).toBeVisible({
        timeout: 20_000,
      });
      const createCard = page.getByTestId('staff-route-create-card');
      await expect(createCard).toBeVisible();
      await expect(createCard.locator('#staff-route-service')).toContainText('Bus & staff transport');
      await expect(createCard.locator('#staff-route-trip-type')).toContainText('Staff Route');
      await expect(createCard.locator('#staff-route-asset-class')).toContainText('Bus / coach');

      // 10.1 Create a weekly staff route series from the roster UI (generates 3 trips).
      const firstStart = localDateTime(7, 8, 0);
      const expectedFirstStart = new Date(firstStart).toISOString();
      await createCard.locator('#staff-route-name').fill('Morning Shift Staff Bus');
      await createCard.locator('#staff-route-route-name').fill('Morning shift · Miyapur → Hitech City');
      await createCard.locator('#staff-route-pickup').fill('Miyapur');
      await createCard.locator('#staff-route-drop').fill('Hitech City');
      await createCard.locator('#staff-route-stops').fill('Kukatpally\nMadhapur');
      await createCard
        .locator('#staff-route-manifest')
        .fill('Asha Rao, 9876500001\nRavi Kumar, 9876500002\nMeera Nair, 9876500003');
      await pickSelect(page, '#staff-route-package', /Staff Shift Bus Plan/);
      await pickSelect(page, '#staff-route-customer', /Staff Route Client/);
      await createCard.locator('#staff-route-count').fill('3');
      await createCard.locator('#staff-route-start').fill(firstStart);
      await expect(createCard.locator('#staff-route-generate-now')).toBeChecked();

      const createWait = page.waitForResponse(
        (r) => r.url().endsWith('/api/v1/recurring-bookings') && r.request().method() === 'POST',
        { timeout: 20_000 },
      );
      await createCard.getByTestId('staff-route-create').click();
      const createRes = await createWait;
      expect(createRes.status(), JSON.stringify(await createRes.text()).slice(0, 900)).toBeLessThan(300);
      const createdBody = await createRes.json();
      const seriesId = String(createdBody?.series?._id || '');
      expect(seriesId).toBeTruthy();
      expect(createdBody.conflicts, JSON.stringify(createdBody.conflicts).slice(0, 900)).toEqual([]);
      expect(createdBody.generated).toHaveLength(3);

      const firstCard = page.getByTestId(`staff-route-card-${seriesId}`);
      await expect(firstCard).toBeVisible({ timeout: 20_000 });
      await expect(firstCard).toContainText('Morning Shift Staff Bus');
      await expect(firstCard).toContainText('Morning shift · Miyapur → Hitech City');
      await expect(firstCard).toContainText('3/3 trips generated');
      await expect(firstCard).toContainText('3 passengers on manifest');
      await expect(firstCard).toContainText('Kukatpally, Madhapur');
      await expect(firstCard.locator('[data-testid^="staff-route-trip-"]')).toHaveCount(3);
      await expect(firstCard).toContainText('Unassigned');

      const rosterAfterCreate = await apiGet(request, ownerToken, '/recurring-bookings/roster');
      expect(rosterAfterCreate.status).toBe(200);
      const rosterSeries1 = rosterAfterCreate.body.series.find((row: any) => row._id === seriesId);
      expect(rosterSeries1, JSON.stringify(rosterAfterCreate.body).slice(0, 700)).toBeTruthy();
      expect(rosterSeries1).toEqual(
        expect.objectContaining({
          name: 'Morning Shift Staff Bus',
          status: 'active',
          frequency: 'weekly',
          interval: 1,
          count: 3,
          generatedCount: 3,
          routeName: 'Morning shift · Miyapur → Hitech City',
          pickup: 'Miyapur',
          drop: 'Hitech City',
          stops: ['Kukatpally', 'Madhapur'],
          manifestCount: 3,
          assetClass: 'bus',
          rentalModel: 'busStaff',
          tripType: 'staff-route',
          customerId,
        }),
      );
      expect(rosterSeries1.bookings).toHaveLength(3);
      const sortedTimes = rosterSeries1.bookings.map((booking: any) => new Date(booking.scheduledAt).getTime());
      expect(sortedTimes[0]).toBe(new Date(expectedFirstStart).getTime());
      expect(sortedTimes[1] - sortedTimes[0]).toBe(7 * 86400000);
      expect(sortedTimes[2] - sortedTimes[1]).toBe(7 * 86400000);
      for (const trip of rosterSeries1.bookings) {
        expect(trip).toEqual(
          expect.objectContaining({
            status: 'Confirmed',
            pickup: 'Miyapur',
            drop: 'Hitech City',
            routeName: 'Morning shift · Miyapur → Hitech City',
            passengers: 3,
            manifestCount: 3,
            stopsCount: 2,
            assignmentState: 'unassigned',
            customerName: 'Staff Route Client',
          }),
        );
      }
      expect(rosterAfterCreate.body.totals).toEqual(
        expect.objectContaining({ series: 1, active: 1, bookings: 3, unassignedBookings: 3 }),
      );
      await shot('01-staff-route-roster.png');

      // 10.2 Assign a vehicle to the first generated trip and see it in the roster.
      const firstTrip = rosterSeries1.bookings[0];
      const assignRes = await apiPatch(request, ownerToken, `/bookings/${firstTrip._id}/assign`, {
        vehicleId: busVehicleId,
      });
      expect(assignRes.status, JSON.stringify(assignRes.body).slice(0, 500)).toBeLessThan(300);
      await page.reload();
      await expect(page.getByTestId(`staff-route-card-${seriesId}`)).toBeVisible({ timeout: 20_000 });
      await expect(page.getByTestId(`staff-route-trip-${firstTrip._id}`)).toContainText('TS09P10BUS1');
      const rosterAfterAssign = await apiGet(request, ownerToken, '/recurring-bookings/roster');
      const assignedTrip = rosterAfterAssign.body.series
        .find((row: any) => row._id === seriesId)
        .bookings.find((trip: any) => trip._id === firstTrip._id);
      expect(assignedTrip).toEqual(
        expect.objectContaining({
          vehiclePlate: 'TS09P10BUS1',
          assignmentState: 'partial',
        }),
      );
      expect(rosterAfterAssign.body.totals.unassignedBookings).toBe(2);

      // 10.3 Edit route + series names in the edit modal.
      await page.getByTestId(`staff-route-edit-${seriesId}`).click();
      const editModal = page.getByRole('dialog', { name: 'Edit staff route' });
      await expect(editModal).toBeVisible();
      await editModal.locator('#staff-route-edit-name').fill('Evening Shift Staff Bus');
      await editModal.locator('#staff-route-edit-route-name').fill('Evening shift · Miyapur → Hitech City');
      const editWait = page.waitForResponse(
        (r) => r.url().endsWith(`/api/v1/recurring-bookings/${seriesId}`) && r.request().method() === 'PATCH',
        { timeout: 20_000 },
      );
      await editModal.getByTestId('staff-route-edit-save').click();
      expect((await editWait).status()).toBeLessThan(300);
      await expect(editModal).toBeHidden({ timeout: 15_000 });
      await expect(page.getByTestId(`staff-route-card-${seriesId}`)).toContainText('Evening Shift Staff Bus');
      await expect(page.getByTestId(`staff-route-card-${seriesId}`)).toContainText(
        'Evening shift · Miyapur → Hitech City',
      );
      const rosterAfterEdit = await apiGet(request, ownerToken, '/recurring-bookings/roster');
      const editedSeries = rosterAfterEdit.body.series.find((row: any) => row._id === seriesId);
      expect(editedSeries).toEqual(
        expect.objectContaining({
          name: 'Evening Shift Staff Bus',
          routeName: 'Evening shift · Miyapur → Hitech City',
        }),
      );

      // 10.4 Pause blocks generation; resume restores the route.
      const pauseWait = page.waitForResponse(
        (r) => r.url().endsWith(`/api/v1/recurring-bookings/${seriesId}`) && r.request().method() === 'PATCH',
        { timeout: 20_000 },
      );
      await page.getByTestId(`staff-route-toggle-${seriesId}`).click();
      expect((await pauseWait).status()).toBeLessThan(300);
      await expect(page.getByTestId(`staff-route-toggle-${seriesId}`)).toHaveText('Resume route');
      await expect(page.getByTestId(`staff-route-generate-${seriesId}`)).toHaveCount(0);
      await shot('02-staff-route-edited-paused.png');
      const pausedGenerate = await apiPost(request, ownerToken, `/recurring-bookings/${seriesId}/generate`, {});
      expect(pausedGenerate.status).toBe(400);
      expect(String(pausedGenerate.body?.message || '')).toMatch(/Series is paused/);

      const resumeWait = page.waitForResponse(
        (r) => r.url().endsWith(`/api/v1/recurring-bookings/${seriesId}`) && r.request().method() === 'PATCH',
        { timeout: 20_000 },
      );
      await page.getByTestId(`staff-route-toggle-${seriesId}`).click();
      expect((await resumeWait).status()).toBeLessThan(300);
      await expect(page.getByTestId(`staff-route-toggle-${seriesId}`)).toHaveText('Pause route');
      await expect(page.getByTestId(`staff-route-generate-${seriesId}`)).toBeDisabled();
      const rosterAfterResume = await apiGet(request, ownerToken, '/recurring-bookings/roster');
      expect(rosterAfterResume.body.series.find((row: any) => row._id === seriesId).status).toBe('active');

      // 10.5 Create a second route without immediate generation, then generate from the roster card.
      const secondStart = localDateTime(8, 19, 0);
      await createCard.locator('#staff-route-name').fill('Night Shift Staff Bus');
      await createCard.locator('#staff-route-route-name').fill('Night shift · Hitech City → Miyapur');
      await createCard.locator('#staff-route-pickup').fill('Hitech City');
      await createCard.locator('#staff-route-drop').fill('Miyapur');
      await createCard.locator('#staff-route-stops').fill('Madhapur');
      await createCard.locator('#staff-route-manifest').fill('Night Rider, 9876500009');
      await pickSelect(page, '#staff-route-package', /Staff Shift Bus Plan/);
      await pickSelect(page, '#staff-route-customer', /Staff Route Client/);
      await createCard.locator('#staff-route-count').fill('2');
      await createCard.locator('#staff-route-start').fill(secondStart);
      await createCard.locator('#staff-route-generate-now').uncheck();

      const createSecondWait = page.waitForResponse(
        (r) => r.url().endsWith('/api/v1/recurring-bookings') && r.request().method() === 'POST',
        { timeout: 20_000 },
      );
      await createCard.getByTestId('staff-route-create').click();
      const createSecondRes = await createSecondWait;
      expect(
        createSecondRes.status(),
        JSON.stringify(await createSecondRes.text()).slice(0, 600),
      ).toBeLessThan(300);
      const secondBody = await createSecondRes.json();
      const secondSeriesId = String(secondBody?._id || '');
      expect(secondSeriesId).toBeTruthy();

      const secondCard = page.getByTestId(`staff-route-card-${secondSeriesId}`);
      await expect(secondCard).toBeVisible({ timeout: 20_000 });
      await expect(secondCard).toContainText('Night Shift Staff Bus');
      await expect(secondCard).toContainText('0/2 trips generated');
      await expect(page.getByTestId(`staff-route-empty-${secondSeriesId}`)).toBeVisible();

      const generateWait = page.waitForResponse(
        (r) =>
          r.url().endsWith(`/api/v1/recurring-bookings/${secondSeriesId}/generate`) &&
          r.request().method() === 'POST',
        { timeout: 20_000 },
      );
      await page.getByTestId(`staff-route-generate-${secondSeriesId}`).click();
      expect((await generateWait).status()).toBeLessThan(300);
      await expect(secondCard).toContainText('2/2 trips generated', { timeout: 15_000 });
      await expect(secondCard.locator('[data-testid^="staff-route-trip-"]')).toHaveCount(2);
      await shot('03-staff-route-generated.png');

      const rosterFinal = await apiGet(request, ownerToken, '/recurring-bookings/roster');
      expect(rosterFinal.body.series).toHaveLength(2);
      const secondSeries = rosterFinal.body.series.find((row: any) => row._id === secondSeriesId);
      expect(secondSeries.bookings).toHaveLength(2);
      expect(secondSeries.nextRunAt).toBeNull();
      expect(rosterFinal.body.totals).toEqual(
        expect.objectContaining({ series: 2, active: 2, bookings: 5, unassignedBookings: 4 }),
      );

      // Staff route roster is available to booking roles but not customers.
      const bookingRole = await loginAs(request, 'booking');
      const roleRoster = await apiGet(request, bookingRole.token, '/recurring-bookings/roster');
      expect(roleRoster.status).toBe(200);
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
