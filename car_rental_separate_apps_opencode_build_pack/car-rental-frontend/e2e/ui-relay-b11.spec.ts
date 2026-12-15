import { test, expect } from '@playwright/test';
import { apiDelete, apiGet, apiPost, loginAs, uniqueToken } from './helpers';
import { customerLogin, staffGoto, staffLogin } from './helpers/ui';

test.describe.configure({ timeout: 240_000 });

function rowsOf(value: any): any[] {
  if (Array.isArray(value)) return value;
  if (Array.isArray(value?.data)) return value.data;
  return [];
}

test.describe('B11 relay dispatch UI', () => {
  test('tenant dispatcher creates a relay journey, opens leg dispatch panel and public leg tracking', async ({
    page,
    request,
  }) => {
    const tenant = await loginAs(request, 'tenant');
    const stamp = uniqueToken('ui-rb').replace(/[^a-z0-9]/gi, '').slice(-8).toUpperCase();

    const branches = await apiGet(request, tenant.token, '/branches');
    const branchId = String(rowsOf(branches.body)[0]?._id || '');
    expect(branchId).toBeTruthy();
    const customers = await apiGet(request, tenant.token, '/customers?search=srikanth&limit=5');
    const customerId = String(rowsOf(customers.body)[0]?._id || '');
    expect(customerId).toBeTruthy();
    const packages = await apiGet(request, tenant.token, `/packages?branchId=${branchId}`);
    const packageId = String(rowsOf(packages.body).find((pkg: any) => pkg.active !== false)?._id || '');
    expect(packageId).toBeTruthy();

    const hub = await apiPost(request, tenant.token, '/relay-hubs', {
      name: `UI Relay Hub ${stamp}`,
      code: `UI${stamp}`.slice(0, 16),
      city: 'Nagpur',
      address: `UI Relay Road ${stamp}, Nagpur`,
      bufferMinutes: 30,
    });
    expect(hub.status, JSON.stringify(hub.body).slice(0, 300)).toBe(201);
    const hubId = String(hub.body?.data?._id || hub.body?._id);

    try {
      await staffLogin(page, 'tenant');
      await staffGoto(page, 'tenant', '/admin/relay');
      await expect(page.getByTestId('relay-dispatch-page')).toBeVisible({ timeout: 20_000 });
      await expect(page.getByRole('heading', { name: 'Relay Dispatch' })).toBeVisible();
      await expect(page.getByTestId('relay-hubs-list')).toContainText(`UI${stamp}`.slice(0, 16));

      await page.getByTestId('relay-customer').selectOption(customerId);
      await page.getByTestId('relay-package').selectOption(packageId);
      await page.getByTestId('relay-to-hub-0').selectOption(hubId);
      // Selecting leg 1 destination hub auto-aligns leg 2 origin hub.
      await expect(page.getByTestId('relay-from-hub-1')).toHaveValue(hubId);
      await page.getByTestId('relay-pickup-0').fill(`UI Origin ${stamp}`);
      await page.getByTestId('relay-dropoff-1').fill(`UI Destination ${stamp}`);
      await page.getByTestId('relay-create-journey').click();

      await page.waitForURL(/\/admin\/bookings\/[a-f0-9]{24}$/i, { timeout: 30_000 });
      const bookingId = page.url().split('/').pop() as string;
      await expect(page.getByTestId('relay-journey-panel')).toBeVisible({ timeout: 20_000 });
      await expect(page.getByTestId('relay-leg-1')).toBeVisible();
      await expect(page.getByTestId('relay-leg-2')).toBeVisible();
      await expect(page.getByTestId('relay-copy-tracking-1')).toBeVisible();
      await expect(page.locator('body')).not.toContainText('Something went wrong');

      // Open the generated per-leg public tracking link.
      const journey = await apiGet(request, tenant.token, `/relay-bookings/${bookingId}`);
      expect(journey.status, JSON.stringify(journey.body).slice(0, 400)).toBe(200);
      const firstLeg = journey.body?.legs?.[0];
      expect(firstLeg?.trackingPath).toContain('/book/relay/');
      await page.goto(firstLeg.trackingPath, { waitUntil: 'load' });
      await expect(page.getByTestId('public-relay-tracking')).toBeVisible({ timeout: 20_000 });
      await expect(page.getByTestId('public-relay-leg-status')).toContainText('Scheduled', { timeout: 20_000 });
      await expect(page.locator('body')).toContainText(`UI Origin ${stamp}`);
      await expect(page.locator('body')).not.toContainText('Something went wrong');
    } finally {
      await apiDelete(request, tenant.token, `/relay-hubs/${hubId}`).catch(() => undefined);
    }
  });

  test('customer portal shows relay legs with per-leg live tracking links', async ({ page, request }) => {
    const tenant = await loginAs(request, 'tenant');
    const stamp = uniqueToken('ui-portal-rb').replace(/[^a-z0-9]/gi, '').slice(-8).toUpperCase();
    const branches = await apiGet(request, tenant.token, '/branches');
    const branchId = String(rowsOf(branches.body)[0]?._id || '');
    const customers = await apiGet(request, tenant.token, '/customers?search=srikanth&limit=5');
    const customerId = String(rowsOf(customers.body)[0]?._id || '');
    const packages = await apiGet(request, tenant.token, `/packages?branchId=${branchId}`);
    const packageId = String(rowsOf(packages.body).find((pkg: any) => pkg.active !== false)?._id || '');
    expect(branchId && customerId && packageId).toBeTruthy();

    const start = new Date(Date.now() + 2 * 24 * 3_600_000);
    start.setMinutes(0, 0, 0);
    const handoff = `Pune Handoff ${stamp}`;
    const created = await apiPost(request, tenant.token, '/relay-bookings', {
      branchId,
      customerId,
      packageId,
      assetClass: 'car',
      legs: [
        {
          pickupAddress: `Mumbai Origin ${stamp}`,
          dropoffAddress: handoff,
          scheduledAt: start.toISOString(),
          estimatedHours: 4,
          estimatedKm: 180,
        },
        {
          pickupAddress: handoff,
          dropoffAddress: `Bengaluru Destination ${stamp}`,
          scheduledAt: new Date(start.getTime() + (4 * 60 + 45) * 60_000).toISOString(),
          estimatedHours: 4,
          estimatedKm: 180,
        },
      ],
    });
    expect(created.status, JSON.stringify(created.body).slice(0, 500)).toBe(201);
    const bookingId = String(created.body?.booking?._id || '');
    expect(bookingId).toBeTruthy();

    await customerLogin(page);
    await page.goto(`/customer/bookings/${bookingId}`, { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('customer-relay-panel')).toBeVisible({ timeout: 25_000 });
    await expect(page.getByTestId('customer-relay-leg')).toHaveCount(2);
    await expect(page.getByTestId('customer-relay-open-1')).toBeVisible();
    await expect(page.getByTestId('customer-relay-panel')).toContainText(`Mumbai Origin ${stamp}`);
    await expect(page.locator('body')).not.toContainText('Something went wrong');
  });
});
