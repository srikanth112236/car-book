import { test, expect } from '@playwright/test';
import { apiDelete, apiGet, apiPost, loginAs, uniqueToken } from './helpers';

test.describe('Phase 3 — rate cards, class templates and availability blocks', () => {
  test('prices by rate card, enforces class templates and blocks availability', async ({ request }) => {
    const tenant = await loginAs(request, 'tenant');
    const branches = await apiGet(request, tenant.token, '/branches');
    const branchRows = branches.body?.data ?? branches.body ?? [];
    const branchId = branchRows[0]?._id;

    const token = uniqueToken('p3');
    const rateCard = await apiPost(request, tenant.token, '/rate-cards', {
      name: `E2E truck card ${token}`,
      assetClass: 'truck',
      branchId,
      rules: [
        {
          unit: 'trip',
          baseRate: 5000,
          minUnits: 1,
          driverBatta: 400,
        },
        {
          unit: 'ton',
          baseRate: 900,
          minUnits: 5,
        },
      ],
    });
    expect([200, 201]).toContain(rateCard.status);
    const rateCardId = rateCard.body?._id || rateCard.body?.data?._id;
    expect(rateCardId).toBeTruthy();

    const list = await apiGet(request, tenant.token, '/rate-cards');
    expect(list.status).toBe(200);
    const rows = list.body?.data ?? list.body ?? [];
    expect(rows.some((c: any) => String(c._id) === String(rateCardId))).toBe(true);

    const templates = await apiGet(request, tenant.token, '/booking-templates');
    expect(templates.status).toBe(200);
    const templateRows = templates.body?.data ?? templates.body ?? [];
    expect(templateRows.some((t: any) => t.assetClass === 'bus')).toBe(true);

    // Truck quote without consignor/consignee/load type is rejected before pricing.
    const badTruck = await apiPost(request, tenant.token, '/quotes', {
      branchId,
      vehicleCategory: 'Truck',
      assetClass: 'truck',
      rateCardId,
      trip: { pickup: 'Hyderabad', drop: 'Vijayawada' },
    });
    expect(badTruck.status).toBe(400);
    expect(String(badTruck.body?.message || '')).toMatch(/consignor/i);

    const truckQuote = await apiPost(request, tenant.token, '/quotes', {
      branchId,
      vehicleCategory: 'Truck',
      assetClass: 'truck',
      rateCardId,
      rateUnit: 'ton',
      units: 8,
      trip: {
        pickup: 'Hyderabad',
        drop: 'Vijayawada',
        consignor: 'E2E Shipper',
        consignee: 'E2E Receiver',
        loadType: 'FMCG cartons',
      },
    });
    expect([200, 201]).toContain(truckQuote.status);
    expect(truckQuote.body?.assetClass).toBe('truck');
    expect(String(truckQuote.body?.rateCardId)).toBe(String(rateCardId));
    expect(Number(truckQuote.body?.total)).toBeGreaterThan(0);

    // Bus bookings need a manifest; the count must match declared passengers.
    const badBus = await apiPost(request, tenant.token, '/quotes', {
      branchId,
      vehicleCategory: 'Bus',
      assetClass: 'bus',
      trip: { pickup: 'Hyderabad', drop: 'Warangal', passengers: 2 },
    });
    expect(badBus.status).toBe(400);
    expect(String(badBus.body?.message || '')).toMatch(/manifest/i);

    const mismatchedBus = await apiPost(request, tenant.token, '/quotes', {
      branchId,
      vehicleCategory: 'Bus',
      assetClass: 'bus',
      trip: { pickup: 'Hyderabad', drop: 'Warangal', passengers: 3 },
      manifest: [{ name: 'One' }, { name: 'Two' }],
    });
    expect(mismatchedBus.status).toBe(400);
    expect(String(mismatchedBus.body?.message || '')).toMatch(/2 entries but 3 passengers/i);

    const goodBus = await apiPost(request, tenant.token, '/quotes', {
      branchId,
      vehicleCategory: 'Bus',
      assetClass: 'bus',
      trip: { pickup: 'Hyderabad', drop: 'Warangal', passengers: 2 },
      manifest: [{ name: 'One', phone: '9876543210' }, { name: 'Two', phone: '9876501234' }],
    });
    expect([200, 201]).toContain(goodBus.status);

    // Registered project sites drive equipment/crane bookings.
    const site = await apiPost(request, tenant.token, '/project-sites', {
      name: `E2E Metro Site ${token}`,
      address: 'Outer Ring Road, Hyderabad',
      contactName: 'Site Engineer',
      contactPhone: '9876543210',
      branchId,
    });
    expect([200, 201]).toContain(site.status);
    const siteId = site.body?._id || site.body?.data?._id;
    expect(siteId).toBeTruthy();

    const craneQuote = await apiPost(request, tenant.token, '/quotes', {
      branchId,
      vehicleCategory: 'Crane',
      assetClass: 'crane',
      projectSiteId: siteId,
      trip: { pickup: 'Yard', drop: 'Site' },
    });
    expect([200, 201]).toContain(craneQuote.status);
    expect(String(craneQuote.body?.projectSiteId)).toBe(String(siteId));

    const siteList = await apiGet(request, tenant.token, '/project-sites?active=true');
    expect(siteList.status).toBe(200);
    const siteRows = siteList.body?.data ?? siteList.body ?? [];
    expect(siteRows.some((s: any) => String(s._id) === String(siteId))).toBe(true);
    await apiDelete(request, tenant.token, `/project-sites/${siteId}`);

    // Availability blocks feed straight into the live availability check.
    const registrationNumber = `TS09P3${token.slice(-6).toUpperCase()}`;
    const vehicle = await apiPost(request, tenant.token, '/vehicles', {
      registrationNumber,
      assetClass: 'car',
      make: 'E2E',
      model: 'Block Test',
      categoryId: 'Sedan',
      branchId,
    });
    expect([200, 201]).toContain(vehicle.status);
    const vehicleId = vehicle.body?._id || vehicle.body?.data?._id;
    expect(vehicleId).toBeTruthy();

    // Cars are compliance-enforced in the demo tenant (rc/insurance/puc):
    // without valid documents the vehicle stays unavailable even unblocked.
    for (const type of ['rc', 'insurance', 'puc']) {
      const doc = await apiPost(request, tenant.token, `/vehicles/${vehicleId}/compliance`, {
        type,
        policyNo: `E2E-${type.toUpperCase()}`,
        provider: 'E2E Provider',
        validTo: new Date(Date.now() + 365 * 86400000).toISOString(),
      });
      expect([200, 201], `${type} compliance doc`).toContain(doc.status);
    }

    const start = new Date(Date.now() + 24 * 3600 * 1000);
    start.setMinutes(0, 0, 0);
    const end = new Date(start.getTime() + 2 * 3600 * 1000);

    const block = await apiPost(request, tenant.token, `/vehicles/${vehicleId}/blocks`, {
      startAt: start.toISOString(),
      endAt: end.toISOString(),
      type: 'maintenance',
      reason: 'E2E scheduled service',
    });
    expect([200, 201]).toContain(block.status);
    const blockId = block.body?._id || block.body?.data?._id;
    expect(blockId).toBeTruthy();

    const check = await apiGet(
      request,
      tenant.token,
      `/availability/check?vehicleId=${vehicleId}&scheduledAt=${encodeURIComponent(start.toISOString())}&estimatedHours=1`,
    );
    expect(check.status).toBe(200);
    expect(check.body?.available).toBe(false);
    expect(
      (check.body?.conflicts ?? []).some((c: any) => /blocked/i.test(String(c.message))),
    ).toBe(true);

    const deleted = await apiDelete(request, tenant.token, `/blocks/${blockId}`);
    expect([200, 204]).toContain(deleted.status);

    const after = await apiGet(
      request,
      tenant.token,
      `/availability/check?vehicleId=${vehicleId}&scheduledAt=${encodeURIComponent(start.toISOString())}&estimatedHours=1`,
    );
    expect(after.status).toBe(200);
    expect(after.body?.available).toBe(true);

    await apiDelete(request, tenant.token, `/vehicles/${vehicleId}`);
    await apiDelete(request, tenant.token, `/rate-cards/${rateCardId}`);
  });
});
