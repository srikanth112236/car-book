import { test, expect } from '@playwright/test';
import { apiGet, apiPatch, apiPost, loginAs } from './helpers';
import { staffGoto, staffLogin } from './helpers/ui';

/**
 * Phase 2 completion: a real offline -> queued -> online -> merged round trip.
 * Seeds an assigned trip through the API, accepts it in the driver UI while the
 * browser is offline (action lands in the localStorage queue), reconnects and
 * verifies the server received the accept with an idempotency key.
 */
test.describe.configure({ timeout: 240_000 });

test('driver trip accept saved offline merges to the server when back online', async ({ page, context, request }) => {
  const tenant = await loginAs(request, 'tenant');

  const drivers = await apiGet(request, tenant.token, '/drivers?limit=100');
  const driver = (drivers.body?.data ?? drivers.body ?? []).find(
    (row: any) => String(row.email || '').toLowerCase() === 'driver1@demo.local',
  );
  expect(driver?._id, 'seeded driver1 exists').toBeTruthy();
  const branchId = driver.branchId || driver.branchIds?.[0];
  expect(branchId, 'driver has a branch').toBeTruthy();

  const customers = await apiGet(request, tenant.token, '/customers?limit=1');
  const customer = (customers.body?.data ?? customers.body ?? [])[0];
  expect(customer?._id, 'seeded customer exists').toBeTruthy();

  // Deterministically prepare one Available car: cars are compliance-enforced,
  // so upload rc/insurance/puc (+365d) before booking (same pattern as Phase 3).
  const vehicles = await apiGet(request, tenant.token, `/vehicles?branchId=${encodeURIComponent(branchId)}&limit=50`);
  const vehicleRows = (vehicles.body?.data ?? vehicles.body ?? []).filter(
    (v: any) => v._id && String(v.assetClass || 'car') === 'car' && String(v.status) === 'Available',
  );
  expect(vehicleRows.length, 'an Available car exists in the driver branch').toBeGreaterThan(0);

  const scheduledAt = new Date(Date.now() + 3 * 3600_000).toISOString();
  let bookingId = '';
  let bookingNumber = '';
  let lastError = '';
  for (const vehicle of vehicleRows.slice(0, 6)) {
    for (const type of ['rc', 'insurance', 'puc']) {
      await apiPost(request, tenant.token, `/vehicles/${vehicle._id}/compliance`, {
        type,
        policyNo: `E2E-${type.toUpperCase()}`,
        provider: 'E2E Provider',
        validTo: new Date(Date.now() + 365 * 86400000).toISOString(),
      });
    }
    const created = await apiPost(request, tenant.token, '/bookings', {
      bookingType: 'one-way',
      branchId: String(branchId),
      customerId: String(customer._id),
      vehicleId: String(vehicle._id),
      withDriver: true,
      scheduledAt,
      trip: { pickup: 'Hyderabad', drop: 'Secunderabad' },
    });
    if ([200, 201].includes(created.status)) {
      bookingId = String(created.body?._id || created.body?.data?._id);
      bookingNumber = String(created.body?.bookingNumber || created.body?.data?.bookingNumber || '');
      break;
    }
    lastError = JSON.stringify(created.body)?.slice(0, 300) || String(created.status);
  }
  expect(bookingId, `a booking could be created for the driver branch (last: ${lastError})`).toBeTruthy();

  const assigned = await apiPatch(request, tenant.token, `/bookings/${bookingId}/assign`, {
    driverId: String(driver._id),
    force: true,
  });
  expect([200, 201], JSON.stringify(assigned.body)?.slice(0, 400)).toContain(assigned.status);

  // Enter the driver portal and open dispatch.
  await staffLogin(page, 'driver');
  await staffGoto(page, 'driver', '/driver/dispatch');
  const card = page.locator('div.rounded-xl', { hasText: bookingNumber }).first();
  await expect(card).toBeVisible({ timeout: 20_000 });
  const acknowledge = card.getByRole('button', { name: /Acknowledge Shift/i });

  // Go offline, then accept: the action must be queued locally.
  await context.setOffline(true);
  await acknowledge.click();
  await expect(page.getByText(/Accept saved offline/i)).toBeVisible({ timeout: 15_000 });

  const queued = await page.evaluate(() =>
    Object.keys(localStorage)
      .filter((key) => key.startsWith('wh-driver-trip-queue'))
      .flatMap((key) => JSON.parse(localStorage.getItem(key) || '[]')),
  );
  expect(queued.some((row: any) => String(row.tripId) === bookingId && row.rideAction === 'Accept')).toBe(true);
  expect(queued.every((row: any) => row.idempotencyKey)).toBe(true);

  // Back online: OfflineSyncBridge flushes the queue.
  await context.setOffline(false);
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await page
    .waitForFunction(
      () =>
        Object.keys(localStorage)
          .filter((key) => key.startsWith('wh-driver-trip-queue'))
          .every((key) => (JSON.parse(localStorage.getItem(key) || '[]') as any[]).length === 0),
      undefined,
      { timeout: 45_000 },
    )
    .catch(() => undefined);
  const remaining = await page.evaluate(() =>
    Object.keys(localStorage)
      .filter((key) => key.startsWith('wh-driver-trip-queue'))
      .flatMap((key) => JSON.parse(localStorage.getItem(key) || '[]')),
  );
  expect(remaining, `queue not drained: ${JSON.stringify(remaining).slice(0, 600)}`).toHaveLength(0);

  // Server truth: ride (or booking) reflects the accepted action.
  const ride = await apiGet(request, tenant.token, `/rides/by-booking/${bookingId}`);
  const booking = await apiGet(request, tenant.token, `/bookings/${bookingId}`);
  const rideStatus = String(ride.body?.status || '');
  const bookingStatus = String(booking.body?.status || booking.body?.data?.status || '');
  expect([rideStatus, bookingStatus].join('|')).toMatch(/accepted/i);

  await context.setOffline(false);
});
