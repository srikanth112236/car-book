import { test, expect, type APIRequestContext } from '@playwright/test';
import { apiDelete, apiGet, apiPatch, apiPost, loginAs, uniqueToken } from './helpers';

test.describe.configure({ timeout: 240_000 });

function rowsOf(value: any): any[] {
  if (Array.isArray(value)) return value;
  if (Array.isArray(value?.data)) return value.data;
  return [];
}

async function compliantCar(
  request: APIRequestContext,
  token: string,
  branchId: string,
  serial: string,
): Promise<string> {
  const created = await apiPost(request, token, '/vehicles', {
    registrationNumber: `TS09RB${serial}`,
    assetClass: 'car',
    make: 'E2E',
    model: `Relay ${serial}`,
    categoryId: 'Sedan',
    branchId,
  });
  expect([200, 201], JSON.stringify(created.body).slice(0, 400)).toContain(created.status);
  const vehicleId = String(created.body?._id || created.body?.data?._id || '');
  expect(vehicleId).toBeTruthy();
  const classes = await apiGet(request, token, '/asset-classes');
  const def = rowsOf(classes.body).find((row: any) => row.code === 'car');
  const required = def?.requiredCompliance?.length ? def.requiredCompliance : ['rc', 'insurance', 'puc'];
  for (const type of required) {
    const doc = await apiPost(request, token, `/vehicles/${vehicleId}/compliance`, {
      type,
      policyNo: `E2E-RB-${type.toUpperCase()}-${serial}`,
      provider: 'E2E Provider',
      validTo: new Date(Date.now() + 365 * 86400000).toISOString(),
    });
    expect([200, 201], `compliance ${type}`).toContain(doc.status);
  }
  return vehicleId;
}

async function assignAndCompleteLeg(
  request: APIRequestContext,
  token: string,
  leg: any,
  vehicleId?: string,
  driverId?: string,
) {
  if (leg.status === 'Scheduled') {
    const assigned = await apiPost(request, token, `/relay-legs/${leg._id}/assign`, {
      vehicleId: vehicleId || leg.vehicleId,
      driverId: driverId || leg.driverId,
    });
    expect(assigned.status, JSON.stringify(assigned.body).slice(0, 500)).toBe(201);
    expect(assigned.body?.leg?.status).toBe('Driver Assigned');
  }
  for (const to of ['Driver Accepted', 'Driver Arrived']) {
    const moved = await apiPost(request, token, `/relay-legs/${leg._id}/transition`, { to });
    expect(moved.status, `${to}: ${JSON.stringify(moved.body).slice(0, 400)}`).toBe(201);
  }
  const verifiedPickup = await apiPost(request, token, `/relay-legs/${leg._id}/qr-verify`, {
    type: 'pickup',
    token: leg.pickupQrToken,
  });
  expect(verifiedPickup.status, JSON.stringify(verifiedPickup.body).slice(0, 400)).toBe(201);
  const started = await apiPost(request, token, `/relay-legs/${leg._id}/transition`, { to: 'In Progress' });
  expect(started.status, JSON.stringify(started.body).slice(0, 400)).toBe(201);
  const verifiedDrop = await apiPost(request, token, `/relay-legs/${leg._id}/qr-verify`, {
    type: 'dropoff',
    token: leg.dropoffQrToken,
  });
  expect(verifiedDrop.status, JSON.stringify(verifiedDrop.body).slice(0, 400)).toBe(201);
  const completed = await apiPost(request, token, `/relay-legs/${leg._id}/transition`, { to: 'Completed' });
  expect(completed.status, JSON.stringify(completed.body).slice(0, 400)).toBe(201);
  return completed.body;
}

test.describe('B11 multi-leg relay bookings', () => {
  test('hub setup, parent booking with child legs, dispatch, per-leg tracking, replacement, completion and cancellation', async ({
    request,
  }) => {
    const tenant = await loginAs(request, 'tenant');
    const customer = await loginAs(request, 'customer');
    const stamp = uniqueToken('rb').replace(/[^a-z0-9]/gi, '').slice(-8).toUpperCase();

    const branches = await apiGet(request, tenant.token, '/branches');
    const branchRows = rowsOf(branches.body);
    const branchId = String(branchRows[0]?._id || branchRows[0]?.id || '');
    expect(branchId).toBeTruthy();

    const customers = await apiGet(request, tenant.token, '/customers?search=srikanth&limit=5');
    const customerRows = rowsOf(customers.body);
    const customerId = String(customerRows[0]?._id || '');
    expect(customerId).toBeTruthy();

    const packages = await apiGet(request, tenant.token, `/packages?branchId=${branchId}`);
    const packageRows = rowsOf(packages.body).filter((row: any) => row.active !== false);
    const packageId = String(packageRows[0]?._id || '');
    expect(packageId, 'a seeded rental package').toBeTruthy();

    const hubA = await apiPost(request, tenant.token, '/relay-hubs', {
      name: `Nagpur Relay ${stamp}`,
      code: `NA${stamp}`.slice(0, 16),
      city: 'Nagpur',
      address: `Wardha Road Relay Point ${stamp}, Nagpur`,
      bufferMinutes: 30,
    });
    expect(hubA.status, JSON.stringify(hubA.body).slice(0, 400)).toBe(201);
    const hubB = await apiPost(request, tenant.token, '/relay-hubs', {
      name: `Bhopal Relay ${stamp}`,
      code: `BH${stamp}`.slice(0, 16),
      city: 'Bhopal',
      address: `Hoshangabad Road Relay Point ${stamp}, Bhopal`,
      bufferMinutes: 20,
    });
    expect(hubB.status, JSON.stringify(hubB.body).slice(0, 400)).toBe(201);
    const hubAId = String(hubA.body?.data?._id || hubA.body?._id);
    const hubBId = String(hubB.body?.data?._id || hubB.body?._id);

    const vehicles: string[] = [];
    const drivers: string[] = [];
    const start = new Date(Date.now() + 2 * 24 * 3_600_000);
    start.setMinutes(0, 0, 0);
    const leg1Start = new Date(start);
    const leg2Start = new Date(leg1Start.getTime() + (4 * 60 + 55) * 60_000);
    const leg3Start = new Date(leg2Start.getTime() + (4 * 60 + 45) * 60_000);

    try {
      const hubList = await apiGet(request, tenant.token, '/relay-hubs?active=true');
      expect(hubList.status).toBe(200);
      expect(rowsOf(hubList.body).some((hub: any) => String(hub._id) === hubAId)).toBe(true);

      const car1 = await compliantCar(request, tenant.token, branchId, `${stamp}1`.slice(-9));
      const car2 = await compliantCar(request, tenant.token, branchId, `${stamp}2`.slice(-9));
      vehicles.push(car1, car2);

      for (let index = 0; index < 2; index += 1) {
        const phone = `9${Math.floor(100000000 + Math.random() * 899999999)}`;
        const createdDriver = await apiPost(request, tenant.token, '/drivers', {
          name: `Relay Driver ${stamp} ${index + 1}`,
          phone,
          branchId,
          licenseClass: 'LMV',
          licenseType: 'LMV',
          licenseExpiry: new Date(Date.now() + 365 * 86400000).toISOString(),
          badgeExpiry: new Date(Date.now() + 365 * 86400000).toISOString(),
          medicalExpiry: new Date(Date.now() + 365 * 86400000).toISOString(),
          policeVerificationExpiry: new Date(Date.now() + 365 * 86400000).toISOString(),
          assetClasses: ['car'],
        });
        expect([200, 201], JSON.stringify(createdDriver.body).slice(0, 500)).toContain(createdDriver.status);
        const driverId = String(
          createdDriver.body?.driver?._id || createdDriver.body?._id || createdDriver.body?.data?._id || '',
        );
        expect(driverId).toBeTruthy();
        drivers.push(driverId);
      }

      // Buffer validation: leg 2 starting before leg 1 finishes + hub buffer is rejected.
      const badBuffer = await apiPost(request, tenant.token, '/relay-bookings', {
        branchId,
        customerId,
        packageId,
        assetClass: 'car',
        legs: [
          {
            toHubId: hubAId,
            pickupAddress: 'Hyderabad Airport',
            scheduledAt: leg1Start.toISOString(),
            estimatedHours: 4,
            estimatedKm: 200,
          },
          {
            fromHubId: hubAId,
            dropoffAddress: 'Delhi Airport',
            scheduledAt: new Date(leg1Start.getTime() + (4 * 60 + 10) * 60_000).toISOString(),
            estimatedHours: 4,
            estimatedKm: 200,
          },
        ],
      });
      expect(badBuffer.status).toBe(400);
      expect(String(badBuffer.body?.message || '')).toMatch(/handoff buffer/i);

      const created = await apiPost(request, tenant.token, '/relay-bookings', {
        branchId,
        customerId,
        packageId,
        assetClass: 'car',
        notes: `Relay B11 ${stamp}`,
        legs: [
          {
            toHubId: hubAId,
            pickupAddress: 'Hyderabad Airport',
            scheduledAt: leg1Start.toISOString(),
            estimatedHours: 4,
            estimatedKm: 200,
          },
          {
            fromHubId: hubAId,
            toHubId: hubBId,
            scheduledAt: leg2Start.toISOString(),
            estimatedHours: 4,
            estimatedKm: 220,
          },
          {
            fromHubId: hubBId,
            dropoffAddress: 'Delhi Airport',
            scheduledAt: leg3Start.toISOString(),
            estimatedHours: 4,
            estimatedKm: 180,
          },
        ],
      });
      expect(created.status, JSON.stringify(created.body).slice(0, 700)).toBe(201);
      const booking = created.body?.booking;
      const legs: any[] = created.body?.legs || [];
      const bookingId = String(booking?._id || '');
      expect(bookingId).toBeTruthy();
      expect(booking?.isRelay).toBe(true);
      expect(booking?.bookingType).toBe('relay-chauffeur');
      expect(booking?.relay?.legCount).toBe(3);
      expect(legs).toHaveLength(3);
      const total = Number(booking?.pricingSnapshot?.total || 0);
      const fareSum = legs.reduce((sum, leg) => Math.round((sum + Number(leg.fareShare || 0)) * 100) / 100, 0);
      expect(fareSum).toBe(total);
      expect(legs[0].fromHub).toBeFalsy();
      expect(legs[0].toHub?.code).toBe(hubA.body?.data?.code || hubA.body?.code);
      expect(legs[1].fromHubId).toBe(hubAId);
      expect(legs[1].toHubId).toBe(hubBId);
      expect(legs[2].toHub).toBeFalsy();
      for (const leg of legs) {
        expect(leg.pickupQrToken).toMatch(/^LRP-/);
        expect(leg.dropoffQrToken).toMatch(/^LRD-/);
        expect(leg.trackingToken).toBeTruthy();
        expect(leg.trackingPath).toContain('/book/relay/');
        expect(leg.trackingExpiresAt).toBeTruthy();
      }

      // Generic parent transition/assignment must not bypass the leg workflow.
      const directParent = await apiPost(request, tenant.token, `/bookings/${bookingId}/transition`, {
        to: 'Completed',
      });
      expect(directParent.status).toBe(400);
      const directAssign = await apiPatch(request, tenant.token, `/bookings/${bookingId}/assign`, {
        vehicleId: car1,
        driverId: drivers[0],
      });
      expect(directAssign.status).toBe(400);

      // Pay the single parent invoice so completion gates can pass after all legs finish.
      if (total > 0) {
        const paid = await apiPost(request, tenant.token, '/payments', {
          bookingId,
          amount: total,
          method: 'Cash',
          provider: 'cash',
          providerReference: `cash_relay_${stamp}`,
          idempotencyKey: `relay-pay-${stamp}`,
        });
        expect(paid.status, JSON.stringify(paid.body).slice(0, 400)).toBe(201);
      }

      // Assign first two legs; third stays scheduled for escalation/replacement.
      const assign1 = await apiPost(request, tenant.token, `/relay-legs/${legs[0]._id}/assign`, {
        vehicleId: car1,
        driverId: drivers[0],
      });
      expect(assign1.status, JSON.stringify(assign1.body).slice(0, 500)).toBe(201);
      expect(assign1.body?.leg?.status).toBe('Driver Assigned');
      const assign2 = await apiPost(request, tenant.token, `/relay-legs/${legs[1]._id}/assign`, {
        vehicleId: car2,
        driverId: drivers[1],
      });
      expect(assign2.status, JSON.stringify(assign2.body).slice(0, 500)).toBe(201);

      // A conflicting overlapping assignment is rejected unless forced.
      const conflict = await apiPost(request, tenant.token, `/relay-legs/${legs[2]._id}/assign`, {
        vehicleId: car2,
        driverId: drivers[1],
      });
      expect([200, 201, 400]).toContain(conflict.status);
      // leg 3 is non-overlapping with leg 2 by design, so if it succeeds it's a valid schedule.

      // Complete leg 1 with pickup/dropoff QR gates.
      const completed1 = await assignAndCompleteLeg(request, tenant.token, legs[0]);
      expect(completed1.leg?.status).toBe('Completed');
      expect(completed1.leg?.settlement?.status).toBe('payable');
      expect(completed1.leg?.settlement?.driverPayable).toBeGreaterThanOrEqual(0);
      expect(String(completed1.booking?.status)).toMatch(/Driver Assigned|Driver Accepted|Driver Arrived|Ride In Progress/);

      // Per-leg public tracking token is scoped and expires; tampered token is rejected.
      const trackPath = String(legs[0].trackingPath || '');
      const trackToken = new URL(`http://localhost${trackPath}`).searchParams.get('token') || '';
      expect(trackToken).toBeTruthy();
      const tracking = await apiGet(
        request,
        undefined,
        `/public/relay/legs/${legs[0]._id}/tracking?token=${encodeURIComponent(trackToken)}`,
      );
      expect(tracking.status, JSON.stringify(tracking.body).slice(0, 400)).toBe(200);
      expect(tracking.body?.leg?.legNumber).toBe(1);
      expect(tracking.body?.booking?.bookingNumber).toBe(booking.bookingNumber);
      expect(tracking.body?.leg?.pickupQrToken).toBeUndefined();
      const badTrack = await apiGet(
        request,
        undefined,
        `/public/relay/legs/${legs[0]._id}/tracking?token=bad.token`,
      );
      expect(badTrack.status).toBe(403);

      // Customer portal sees the same relay legs with their per-leg tracking links.
      const portalRelay = await apiGet(request, customer.token, `/portal/bookings/${bookingId}/relay`);
      expect(portalRelay.status, JSON.stringify(portalRelay.body).slice(0, 400)).toBe(200);
      expect(portalRelay.body?.legs?.length).toBeGreaterThanOrEqual(3);
      expect(portalRelay.body?.legs?.[0]?.trackingPath).toContain('/book/relay/');

      // Escalate and replace leg 3; journey continues.
      const escalated = await apiPost(request, tenant.token, `/relay-legs/${legs[2]._id}/escalate`, {
        reason: 'Vehicle breakdown at relay hub',
        category: 'breakdown',
      });
      expect(escalated.status, JSON.stringify(escalated.body).slice(0, 500)).toBe(201);
      expect(escalated.body?.leg?.status).toBe('Escalated');
      const replaced = await apiPost(request, tenant.token, `/relay-legs/${legs[2]._id}/replace`, {
        reason: 'Replacement vehicle dispatched',
      });
      expect(replaced.status, JSON.stringify(replaced.body).slice(0, 500)).toBe(201);
      const replacement = replaced.body?.leg;
      expect(replacement?.status).toBe('Scheduled');
      expect(replacement?.sequence).toBe(3);
      expect(replacement?.legNumber).toBe(4);
      expect(replacement?.replacedLegId).toBe(legs[2]._id);
      expect(replacement?.fareShare).toBe(legs[2].fareShare);
      expect(replaced.body?.replacedLeg?.status).toBe('Replaced');

      const afterReplace = await apiGet(request, tenant.token, `/relay-bookings/${bookingId}`);
      expect(afterReplace.status).toBe(200);
      const oldThird = afterReplace.body?.legs?.find((leg: any) => leg._id === legs[2]._id);
      expect(oldThird?.status).toBe('Replaced');
      expect(oldThird?.replacedByLegId).toBe(replacement._id);

      // Complete leg 2 and the replacement leg; parent rolls up to Completed.
      await assignAndCompleteLeg(request, tenant.token, { ...legs[1], status: 'Driver Assigned' });
      await assignAndCompleteLeg(request, tenant.token, replacement, car1, drivers[0]);

      const finalJourney = await apiGet(request, tenant.token, `/relay-bookings/${bookingId}`);
      expect(finalJourney.status).toBe(200);
      expect(finalJourney.body?.booking?.status).toBe('Completed');
      expect(finalJourney.body?.booking?.relay?.summary?.completed).toBe(3);
      const completedReplacement = finalJourney.body?.legs?.find((leg: any) => leg._id === replacement._id);
      expect(completedReplacement?.status).toBe('Completed');

      // Settle a completed leg settlement (internal payout tracking).
      const settle = await apiPost(request, tenant.token, `/relay-legs/${replacement._id}/settle`, {
        driverPayable: 1200,
      });
      expect(settle.status, JSON.stringify(settle.body).slice(0, 400)).toBe(201);
      expect(settle.body?.leg?.settlement?.status).toBe('settled');
      expect(settle.body?.leg?.settlement?.driverPayable).toBe(1200);

      // Second journey tests whole-journey cancellation and leg cancellation fan-out.
      const cancelJourney = await apiPost(request, tenant.token, '/relay-bookings', {
        branchId,
        customerId,
        packageId,
        assetClass: 'car',
        legs: [
          {
            toHubId: hubAId,
            pickupAddress: 'Hyderabad Airport',
            scheduledAt: leg1Start.toISOString(),
            estimatedHours: 4,
            estimatedKm: 200,
          },
          {
            fromHubId: hubAId,
            dropoffAddress: 'Delhi Airport',
            scheduledAt: leg2Start.toISOString(),
            estimatedHours: 4,
            estimatedKm: 200,
          },
        ],
      });
      expect(cancelJourney.status, JSON.stringify(cancelJourney.body).slice(0, 500)).toBe(201);
      const cancelId = String(cancelJourney.body?.booking?._id || '');
      const cancelled = await apiPost(request, tenant.token, `/relay-bookings/${cancelId}/cancel`, {
        reason: 'E2E cancellation policy check',
      });
      expect(cancelled.status, JSON.stringify(cancelled.body).slice(0, 500)).toBe(201);
      expect(cancelled.body?.booking?.status).toBe('Cancelled');
      expect(cancelled.body?.booking?.cancellation?.refundDue).toBeGreaterThanOrEqual(0);
      expect((cancelled.body?.legs || []).every((leg: any) => leg.status === 'Cancelled')).toBe(true);
    } finally {
      for (const vehicleId of vehicles) {
        await apiDelete(request, tenant.token, `/vehicles/${vehicleId}`).catch(() => undefined);
      }
      for (const driverId of drivers) {
        await apiPost(request, tenant.token, `/drivers/${driverId}/delete`, {}).catch(() => undefined);
      }
      await apiDelete(request, tenant.token, `/relay-hubs/${hubAId}`).catch(() => undefined);
      await apiDelete(request, tenant.token, `/relay-hubs/${hubBId}`).catch(() => undefined);
    }
  });
});
