import { test, expect } from '@playwright/test';
import { apiDelete, apiGet, apiPost, loginAs, randomPhone, uniqueToken } from './helpers';
import { staffGoto, staffLogin } from './helpers/ui';

/**
 * Regressions for the defects found in the live built-in-browser run:
 *  - optional numeric lead field (blank passengers) silently blocked submit
 *  - Add Vehicle sent an unsupported `status` field
 *  - Add Driver sent `maxDutyHours` + blank optional strings rejected by the API
 *  - manual payment recording failed with duplicate null providerReference
 */
test.describe('Live browser defect regressions', () => {
  test('lead form accepts blank optional passengers and shows an error for invalid pax', async ({ page }) => {
    test.skip(
      (page.viewportSize()?.width ?? 1280) < 768,
      'Lead list rows are desktop-layout only; the form itself is covered by the desktop project',
    );
    await staffLogin(page, 'tenant');
    await staffGoto(page, 'tenant', '/admin/leads');

    await page.getByRole('button', { name: /^New lead$/i }).click();
    const drawer = page.getByRole('dialog', { name: 'New lead' });
    await expect(drawer).toBeVisible();

    const name = `E2E Blank Pax ${uniqueToken('pax')}`;
    await drawer.locator('#ld-name').fill(name);
    await drawer.locator('#ld-phone').fill(randomPhone());

    // Invalid explicit value is now surfaced instead of failing silently.
    await drawer.locator('#ld-pax').fill('0');
    await drawer.getByRole('button', { name: 'Create lead' }).click();
    await expect(drawer.getByText('Passengers must be ≥ 1')).toBeVisible();

    // Clearing the optional field must create the lead.
    await drawer.locator('#ld-pax').fill('');
    const created = page.waitForResponse(
      (res) => res.url().endsWith('/api/v1/leads') && res.request().method() === 'POST',
    );
    await drawer.getByRole('button', { name: 'Create lead' }).click();
    const response = await created;
    expect(response.status()).toBe(201);
    await expect(drawer).toBeHidden();
    await expect(page.getByText(name).first()).toBeVisible();
    await expect(page.getByText('Lead created').first()).toBeVisible();
  });

  test('vehicle form creates a vehicle with optional numeric fields blank', async ({ page, request }) => {
    await staffLogin(page, 'tenant');
    await staffGoto(page, 'tenant', '/admin/vehicles');

    await page.getByRole('button', { name: /^\+ Add vehicle$/ }).click();
    const drawer = page.getByRole('dialog', { name: 'Add a vehicle' });
    await expect(drawer).toBeVisible();

    const registration = `KA01LF${uniqueToken('v').replace(/\D/g, '').slice(-6).padStart(6, '0')}`;
    await drawer.locator('#vh-reg').fill(registration);
    await drawer.locator('#vh-make').fill('Maruti');
    await drawer.locator('#vh-model').fill('Ciaz');
    const created = page.waitForResponse(
      (res) => res.url().endsWith('/api/v1/vehicles') && res.request().method() === 'POST',
    );
    await drawer.getByRole('button', { name: 'Add vehicle', exact: true }).click();
    const response = await created;
    expect(response.status(), await response.text()).toBe(201);
    await expect(drawer).toBeHidden();
    await expect(page.getByText('Vehicle added successfully').first()).toBeVisible();

    await page.locator('#vh-search').fill(registration);
    await expect(page.getByText(registration).first()).toBeVisible();

    const createdVehicle = await response.json();
    const tenant = await loginAs(request, 'tenant');
    if (createdVehicle?._id) {
      await apiDelete(request, tenant.token, `/vehicles/${createdVehicle._id}`);
    }
  });

  test('driver form creates a driver with blank optional verification and default duty hours', async ({ page, request }) => {
    test.skip(
      (page.viewportSize()?.width ?? 1280) < 768,
      'Driver list rows are desktop-layout only; the form itself is covered by the desktop project',
    );
    await staffLogin(page, 'tenant');
    await staffGoto(page, 'tenant', '/admin/drivers');

    await page.getByRole('button', { name: /^\+ Add driver$/ }).click();
    const drawer = page.getByRole('dialog', { name: 'Add a driver' });
    await expect(drawer).toBeVisible();

    const tag = uniqueToken('drv').replace(/[^a-z0-9]/gi, '').slice(-8);
    const name = `E2E Driver ${tag}`;
    const phone = randomPhone();
    await drawer.locator('#dr-name').fill(name);
    await drawer.locator('#dr-phone').fill(phone);
    await drawer.locator('#dr-email').fill(`e2e.driver.${tag}@example.com`);
    await drawer.getByRole('button', { name: /Next: License & Experience/ }).click();

    await drawer.locator('#dr-lic-no').fill(`KA012020${tag.slice(0, 6).toUpperCase()}`);
    await drawer.getByRole('button', { name: /Next: Govt Verification/ }).click();

    // Aadhaar / IFSC / bank fields intentionally left blank.
    await drawer.getByRole('button', { name: /Next: Hub & Payroll/ }).click();

    const created = page.waitForResponse(
      (res) => res.url().endsWith('/api/v1/drivers') && res.request().method() === 'POST',
    );
    // The credentials overlay renders as soon as the API responds, which can
    // intercept Playwright's actionability wait after the click has fired.
    await drawer.getByRole('button', { name: /Save New Driver/ }).evaluate((el: HTMLButtonElement) => el.click());
    const response = await created;
    expect(response.status(), await response.text()).toBe(201);
    await expect(page.getByRole('heading', { name: 'Driver Created Successfully!' })).toBeVisible();
    await expect(page.getByRole('button', { name: /Close & Finish/ })).toBeVisible();
    const createdDriver = await response.json();
    expect(Number(createdDriver?.driver?.maxDutyHours)).toBe(10);

    await page.getByRole('button', { name: /Close & Finish/ }).click();
    await expect(drawer).toBeHidden();
    await expect(page.getByText(name).first()).toBeVisible();

    const tenant = await loginAs(request, 'tenant');
    const driverId = String(createdDriver?.driver?._id || '');
    if (driverId) {
      await apiDelete(request, tenant.token, `/drivers/${driverId}`);
    }
  });

  test('two manual payments without providerReference both record on a booking', async ({ request }) => {
    const tenant = await loginAs(request, 'tenant');
    const branches = await apiGet(request, tenant.token, '/branches');
    const branchId = String((branches.body?.data ?? branches.body ?? [])[0]?._id || '');
    expect(branchId).toBeTruthy();
    const customers = await apiGet(request, tenant.token, '/customers?limit=5');
    const customerId = String((customers.body?.data ?? customers.body ?? [])[0]?._id || '');
    expect(customerId).toBeTruthy();
    const packages = await apiGet(request, tenant.token, `/packages?branchId=${branchId}`);
    const pkg = (packages.body?.data ?? packages.body ?? [])[0];
    expect(pkg?._id).toBeTruthy();

    const scheduledAt = new Date(Date.now() + 40 * 86400000);
    scheduledAt.setUTCHours(4, 30, 0, 0);
    const booking = await apiPost(request, tenant.token, '/bookings', {
      bookingType: 'one-way',
      branchId,
      customerId,
      assetClass: 'car',
      packageId: String(pkg._id),
      scheduledAt: scheduledAt.toISOString(),
      withDriver: true,
      trip: { pickup: 'Bengaluru', drop: 'Mysuru' },
    });
    expect([200, 201], JSON.stringify(booking.body).slice(0, 500)).toContain(booking.status);
    const bookingId = String(booking.body?._id || booking.body?.data?._id || '');
    expect(bookingId).toBeTruthy();
    expect(Number(booking.body?.pricingSnapshot?.total || 0)).toBeGreaterThan(250);

    for (const amount of [100, 150]) {
      const paid = await apiPost(request, tenant.token, '/payments', {
        bookingId,
        amount,
        method: 'UPI',
      });
      expect(paid.status, JSON.stringify(paid.body).slice(0, 500)).toBe(201);
      expect(paid.body?.paymentNumber).toMatch(/^PAY-/);
      expect(Number(paid.body?.amount)).toBe(amount);
    }

    const after = await apiGet(request, tenant.token, `/bookings/${bookingId}`);
    expect(after.status).toBe(200);
    expect(Number(after.body?.paymentSummary?.paid)).toBe(250);
    expect(Number(after.body?.paymentSummary?.balance)).toBe(
      Number(booking.body.pricingSnapshot.total) - 250,
    );
  });
});
