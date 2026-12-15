import { test, expect, type APIRequestContext } from '@playwright/test';
import { apiDelete, apiGet, apiPatch, apiPost, loginAs, uniqueToken } from './helpers';

test.describe.configure({ timeout: 180_000 });

async function compliantVehicle(
  request: APIRequestContext,
  token: string,
  assetClass: string,
  branchId: string,
  extra: Record<string, any>,
): Promise<string> {
  const tokenPart = uniqueToken('ops').slice(-5).toUpperCase();
  const created = await apiPost(request, token, '/vehicles', {
    registrationNumber: `TS09OPS${tokenPart}`,
    assetClass,
    branchId,
    ...extra,
  });
  expect([200, 201], JSON.stringify(created.body)?.slice(0, 400)).toContain(created.status);
  const vehicleId = String(created.body?._id || created.body?.data?._id || '');
  expect(vehicleId).toBeTruthy();

  const classes = await apiGet(request, token, '/asset-classes');
  const rows = classes.body?.data ?? classes.body ?? [];
  const def = (Array.isArray(rows) ? rows : []).find((row: any) => row.code === assetClass);
  for (const type of def?.requiredCompliance ?? []) {
    const doc = await apiPost(request, token, `/vehicles/${vehicleId}/compliance`, {
      type,
      policyNo: `E2E-${type.toUpperCase()}`,
      provider: 'E2E Provider',
      validTo: new Date(Date.now() + 365 * 86400000).toISOString(),
    });
    expect(doc.status, `compliance ${assetClass}/${type}`).toBeLessThan(400);
  }
  return vehicleId;
}

test.describe('Deep per-class operations (Phase 3)', () => {
  test('capacity guards, hour-metered handover and class operations report', async ({ request }) => {
    const tenant = await loginAs(request, 'tenant');
    const branches = await apiGet(request, tenant.token, '/branches');
    const branchRows = branches.body?.data ?? branches.body ?? [];
    const branchId = String(branchRows[0]?._id || '');
    expect(branchId).toBeTruthy();

    const customers = await apiGet(request, tenant.token, '/customers?limit=1');
    const customerRows = customers.body?.data ?? customers.body ?? [];
    const customerId = String(customerRows[0]?._id || '');
    expect(customerId).toBeTruthy();

    const scheduledAt = new Date(Date.now() + 4 * 3600_000).toISOString();
    const cleanup: string[] = [];

    try {
      // --- Seats: a 10-seat bus cannot take a 12-passenger manifest ---
      const busId = await compliantVehicle(request, tenant.token, 'bus', branchId, {
        attrs: { seats: 10, seatLayout: '2x2', permitType: 'contract' },
      });
      cleanup.push(busId);

      const tooMany = await apiPost(request, tenant.token, '/bookings', {
        bookingType: 'one-way',
        branchId,
        customerId,
        assetClass: 'bus',
        scheduledAt,
        withDriver: false,
        trip: { pickup: 'Hyderabad', drop: 'Warangal', passengers: 12 },
        manifest: Array.from({ length: 12 }, (_, i) => ({ name: `Pax ${i + 1}` })),
      });
      expect([200, 201], JSON.stringify(tooMany.body)?.slice(0, 400)).toContain(tooMany.status);
      const tooManyId = String(tooMany.body?._id || tooMany.body?.data?._id || '');
      expect(tooManyId).toBeTruthy();

      const blockedBus = await apiPatch(request, tenant.token, `/bookings/${tooManyId}/assign`, {
        vehicleId: busId,
      });
      expect(blockedBus.status).toBe(400);
      expect(String(blockedBus.body?.message || '')).toMatch(/seats|manifest/i);

      const busBooking = await apiPost(request, tenant.token, '/bookings', {
        bookingType: 'one-way',
        branchId,
        customerId,
        assetClass: 'bus',
        scheduledAt,
        withDriver: false,
        trip: { pickup: 'Hyderabad', drop: 'Warangal', passengers: 2 },
        manifest: [{ name: 'Pax 1' }, { name: 'Pax 2' }],
      });
      expect([200, 201], JSON.stringify(busBooking.body)?.slice(0, 400)).toContain(busBooking.status);
      const busBookingId = String(busBooking.body?._id || busBooking.body?.data?._id || '');
      expect(busBookingId).toBeTruthy();

      const options = await apiGet(request, tenant.token, `/bookings/${busBookingId}/assignment-options`);
      expect(options.status).toBe(200);
      const optionVehicles: any[] = options.body?.vehicles ?? [];
      expect(optionVehicles.some((v: any) => String(v._id) === busId)).toBe(true);
      expect(optionVehicles.every((v: any) => v.assetClass === 'bus')).toBe(true);

      const goodBus = await apiPatch(request, tenant.token, `/bookings/${busBookingId}/assign`, {
        vehicleId: busId,
      });
      expect([200, 201], JSON.stringify(goodBus.body)?.slice(0, 400)).toContain(goodBus.status);

      // --- Load: a 5-tonne truck cannot take a 6-tonne load but can take 3 ---
      const truckId = await compliantVehicle(request, tenant.token, 'truck', branchId, {
        attrs: { tonnage: 5, bodyType: 'Open', axles: 2 },
      });
      cleanup.push(truckId);
      const truckTrip = {
        pickup: 'Hyderabad',
        drop: 'Vijayawada',
        consignor: 'E2E Shipper',
        consignee: 'E2E Receiver',
        loadType: 'Cartons',
      };
      const heavy = await apiPost(request, tenant.token, '/bookings', {
        bookingType: 'one-way',
        branchId,
        customerId,
        assetClass: 'truck',
        scheduledAt,
        withDriver: false,
        trip: truckTrip,
        loadDetails: { weightT: 6 },
      });
      expect([200, 201], JSON.stringify(heavy.body)?.slice(0, 400)).toContain(heavy.status);
      const heavyId = String(heavy.body?._id || heavy.body?.data?._id || '');
      const blockedTruck = await apiPatch(request, tenant.token, `/bookings/${heavyId}/assign`, {
        vehicleId: truckId,
      });
      expect(blockedTruck.status).toBe(400);
      expect(String(blockedTruck.body?.message || '')).toMatch(/load|tonnage/i);

      const light = await apiPost(request, tenant.token, '/bookings', {
        bookingType: 'one-way',
        branchId,
        customerId,
        assetClass: 'truck',
        scheduledAt,
        withDriver: false,
        trip: truckTrip,
        loadDetails: { weightT: 3 },
      });
      expect([200, 201], JSON.stringify(light.body)?.slice(0, 400)).toContain(light.status);
      const lightId = String(light.body?._id || light.body?.data?._id || '');
      const fitTruck = await apiPatch(request, tenant.token, `/bookings/${lightId}/assign`, {
        vehicleId: truckId,
      });
      expect([200, 201], JSON.stringify(fitTruck.body)?.slice(0, 400)).toContain(fitTruck.status);

      // --- Hour meter: JCB handover accepts engine hours, rejects wrong units and rollback ---
      const jcbId = await compliantVehicle(request, tenant.token, 'jcb', branchId, {
        attrs: { operatingWeightT: 7, bucketCapacityM3: 1.2 },
        engineHours: 1200,
      });
      cleanup.push(jcbId);
      const jcb = await apiGet(request, tenant.token, `/vehicles/${jcbId}`);
      expect(jcb.status).toBe(200);
      expect(jcb.body?.meterType).toBe('hours');

      const templateName = `E2E JCB Handover ${uniqueToken('jcb')}`;
      const template = await apiPost(request, tenant.token, '/inspections/templates', {
        name: templateName,
        assetClass: 'jcb',
        version: 'v1',
        active: true,
        items: [{ key: 'meterReading', label: 'Hour meter reading', required: true, type: 'number' }],
      });
      expect([200, 201], JSON.stringify(template.body)?.slice(0, 300)).toContain(template.status);

      const jcbBooking = await apiPost(request, tenant.token, '/bookings', {
        bookingType: 'one-way',
        branchId,
        customerId,
        assetClass: 'jcb',
        scheduledAt,
        withDriver: false,
        trip: { site: 'E2E Metro Site' },
      });
      expect([200, 201], JSON.stringify(jcbBooking.body)?.slice(0, 400)).toContain(jcbBooking.status);
      const jcbBookingId = String(jcbBooking.body?._id || jcbBooking.body?.data?._id || '');
      const assignJcb = await apiPatch(request, tenant.token, `/bookings/${jcbBookingId}/assign`, {
        vehicleId: jcbId,
      });
      expect([200, 201], JSON.stringify(assignJcb.body)?.slice(0, 400)).toContain(assignJcb.status);

      const wrongUnit = await apiPost(request, tenant.token, '/inspections/staff', {
        bookingId: jcbBookingId,
        type: 'pickup',
        checklist: { meterReading: 1250 },
        meterReading: 1250,
        meterUnit: 'km',
      });
      expect(wrongUnit.status).toBe(400);
      expect(String(wrongUnit.body?.message || '')).toMatch(/metered in engine hours/i);

      const rollback = await apiPost(request, tenant.token, '/inspections/staff', {
        bookingId: jcbBookingId,
        type: 'pickup',
        checklist: { meterReading: 1000 },
        meterReading: 1000,
        meterUnit: 'hours',
      });
      expect(rollback.status).toBe(400);
      expect(String(rollback.body?.message || '')).toMatch(/cannot be lower than the vehicle's recorded/i);

      const pickup = await apiPost(request, tenant.token, '/inspections/staff', {
        bookingId: jcbBookingId,
        type: 'pickup',
        checklist: { meterReading: 1250 },
        meterReading: 1250,
        meterUnit: 'hours',
      });
      expect([200, 201], JSON.stringify(pickup.body)?.slice(0, 400)).toContain(pickup.status);
      const pickupId = String(pickup.body?._id || '');
      expect(pickup.body?.meterType).toBe('hours');
      expect(Number(pickup.body?.meterReading)).toBe(1250);
      expect(pickup.body?.odometer).toBeUndefined();

      const approved = await apiPost(request, tenant.token, `/inspections/${pickupId}/approve`, {
        overrideReason: 'E2E owner self approval for meter check',
      });
      expect([200, 201], JSON.stringify(approved.body)?.slice(0, 400)).toContain(approved.status);
      const jcbAfter = await apiGet(request, tenant.token, `/vehicles/${jcbId}`);
      expect(Number(jcbAfter.body?.engineHours)).toBe(1250);
      const bookingAfter = await apiGet(request, tenant.token, `/bookings/${jcbBookingId}`);
      const bookingDoc = bookingAfter.body?.data ?? bookingAfter.body;
      expect(Number(bookingDoc?.pickupHandover?.meterReading)).toBe(1250);
      expect(bookingDoc?.pickupHandover?.meterType).toBe('hours');

      // --- Report: class rows include meter mode and operations counters ---
      const report = await apiGet(request, tenant.token, '/reports/asset-class-utilization');
      expect(report.status).toBe(200);
      const reportRows: any[] = report.body?.data ?? [];
      const jcbRow = reportRows.find((row: any) => row.assetClass === 'jcb');
      expect(jcbRow).toBeTruthy();
      expect(jcbRow.meterType).toBe('hours');
      expect(jcbRow.meterLabel).toBe('Engine hours');
      for (const field of ['activeBookings', 'completedTrips', 'revenue', 'usedUnits', 'extraUnits', 'extraAmount']) {
        expect(typeof jcbRow[field], `report field ${field}`).toBe('number');
      }
      const busRow = reportRows.find((row: any) => row.assetClass === 'bus');
      expect(busRow?.meterType).toBe('km');
    } finally {
      for (const id of cleanup) {
        await apiDelete(request, tenant.token, `/vehicles/${id}`).catch(() => undefined);
      }
    }
  });
});
