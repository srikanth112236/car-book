import { test, expect } from '@playwright/test';
import {
  API_BASE,
  apiDelete,
  apiGet,
  apiPatch,
  apiPost,
  loginAs,
  uniqueToken,
} from './helpers';

const CONFIG_KEYS = [
  'legalName',
  'gstin',
  'stateCode',
  'taxRate',
  'gstEnabled',
  'taxInclusive',
  'timezone',
  'openTime',
  'closeTime',
  'weeklyOff',
  'turnaroundMinutes',
  'allowedAssetClasses',
  'enforceCarCompliance',
  'enforceNonCarCompliance',
  'invoicePrefix',
  'currency',
  'defaultRateCardIds',
];

function configPayload(raw: any) {
  const out: Record<string, any> = {};
  for (const key of CONFIG_KEYS) out[key] = raw?.[key] ?? null;
  return out;
}

test.describe('Phase 1 — BranchConfig inheritance and branch variation', () => {
  test('two branches vary tax, rate card, invoice series and operating hours', async ({ request }) => {
    const tenant = await loginAs(request, 'tenant');
    const branchesRes = await apiGet(request, tenant.token, '/branches');
    const branches = branchesRes.body?.data ?? branchesRes.body ?? [];
    expect(branches.length).toBeGreaterThanOrEqual(2);
    const branchA = branches[0];
    const branchB = branches.find((b: any) => String(b._id) !== String(branchA._id));
    expect(branchB).toBeTruthy();
    const aId = String(branchA._id);
    const bId = String(branchB._id);

    const originalA = await apiGet(request, tenant.token, `/branches/${aId}/config`);
    const originalB = await apiGet(request, tenant.token, `/branches/${bId}/config`);
    expect(originalA.status).toBe(200);
    expect(originalB.status).toBe(200);
    const rawA = originalA.body?.config ?? {};
    const rawB = originalB.body?.config ?? {};
    const originalParentB = branchB.parentBranchId ?? null;
    let carAId: string | undefined;
    let carBId: string | undefined;
    let cardAId: string | undefined;
    let cardBId: string | undefined;

    try {
    const token = uniqueToken('p1');
    const carA = await apiPost(request, tenant.token, '/vehicles', {
      registrationNumber: `TS09P1A${token.slice(-5).toUpperCase()}`,
      assetClass: 'car',
      make: 'BranchA',
      model: 'Config',
      categoryId: 'Sedan',
      branchId: aId,
      currentKm: 1000,
    });
    const carB = await apiPost(request, tenant.token, '/vehicles', {
      registrationNumber: `TS09P1B${token.slice(-5).toUpperCase()}`,
      assetClass: 'car',
      make: 'BranchB',
      model: 'Config',
      categoryId: 'Sedan',
      branchId: bId,
      currentKm: 1000,
    });
    expect([200, 201]).toContain(carA.status);
    expect([200, 201]).toContain(carB.status);
    carAId = carA.body?._id || carA.body?.data?._id;
    carBId = carB.body?._id || carB.body?.data?._id;

    const cardA = await apiPost(request, tenant.token, '/rate-cards', {
      name: `P1 card A ${token}`,
      assetClass: 'car',
      branchId: aId,
      rules: [{ unit: 'day', baseRate: 5000, minUnits: 1 }],
    });
    const cardB = await apiPost(request, tenant.token, '/rate-cards', {
      name: `P1 card B ${token}`,
      assetClass: 'car',
      branchId: bId,
      rules: [{ unit: 'day', baseRate: 7000, minUnits: 1 }],
    });
    expect([200, 201]).toContain(cardA.status);
    expect([200, 201]).toContain(cardB.status);
    cardAId = cardA.body?._id || cardA.body?.data?._id;
    cardBId = cardB.body?._id || cardB.body?.data?._id;

    const savedA = await apiPatch(request, tenant.token, `/branches/${aId}/config`, {
      taxRate: 5,
      invoicePrefix: 'CFGA',
      openTime: '10:00',
      closeTime: '18:00',
      weeklyOff: [0],
      timezone: 'Asia/Kolkata',
      allowedAssetClasses: ['car'],
      enforceCarCompliance: false,
      defaultRateCardIds: { car: cardAId },
    });
    const savedB = await apiPatch(request, tenant.token, `/branches/${bId}/config`, {
      taxRate: 18,
      invoicePrefix: 'CFGB',
      openTime: '00:00',
      closeTime: '23:59',
      weeklyOff: [],
      timezone: 'Asia/Kolkata',
      defaultRateCardIds: { car: cardBId },
    });
    expect([200, 201]).toContain(savedA.status);
    expect([200, 201]).toContain(savedB.status);

    const getA = await apiGet(request, tenant.token, `/branches/${aId}/config`);
    const getB = await apiGet(request, tenant.token, `/branches/${bId}/config`);
    expect(getA.body?.effective?.taxRate).toBe(5);
    expect(getA.body?.effective?.invoicePrefix).toBe('CFGA');
    expect(getB.body?.effective?.taxRate).toBe(18);
    expect(getB.body?.effective?.invoicePrefix).toBe('CFGB');
    expect(getA.body?.sources?.taxRate).toBe(`branch:${aId}`);

    // Parent inheritance and child override.
    const setParent = await apiPatch(request, tenant.token, `/branches/${bId}`, { parentBranchId: aId });
    expect([200, 201]).toContain(setParent.status);
    const clearBTax = await apiPatch(request, tenant.token, `/branches/${bId}/config`, { taxRate: null });
    expect([200, 201]).toContain(clearBTax.status);
    const inherited = await apiGet(request, tenant.token, `/branches/${bId}/config`);
    expect(inherited.body?.effective?.taxRate).toBe(5);
    expect(inherited.body?.sources?.taxRate).toBe(`branch:${aId}`);
    const restoredBTax = await apiPatch(request, tenant.token, `/branches/${bId}/config`, { taxRate: 18 });
    expect([200, 201]).toContain(restoredBTax.status);

    // Branch-specific tax and default rate card resolution.
    const quoteA = await apiPost(request, tenant.token, '/quotes', {
      branchId: aId,
      vehicleCategory: 'Sedan',
      assetClass: 'car',
      bookingType: 'one-way',
      trip: { pickup: 'Hyderabad', drop: 'Secunderabad' },
      rateUnit: 'day',
      units: 1,
    });
    const quoteB = await apiPost(request, tenant.token, '/quotes', {
      branchId: bId,
      vehicleCategory: 'Sedan',
      assetClass: 'car',
      bookingType: 'one-way',
      trip: { pickup: 'Hyderabad', drop: 'Secunderabad' },
      rateUnit: 'day',
      units: 1,
    });
    expect([200, 201]).toContain(quoteA.status);
    expect([200, 201]).toContain(quoteB.status);
    expect(Number(quoteA.body?.subtotal)).toBe(5000);
    expect(Number(quoteB.body?.subtotal)).toBe(7000);
    expect(Number(quoteA.body?.tax)).toBeCloseTo(250, 2);
    expect(Number(quoteB.body?.tax)).toBeCloseTo(1260, 2);
    expect(String(quoteA.body?.rateCardId)).toBe(String(cardAId));
    expect(String(quoteB.body?.rateCardId)).toBe(String(cardBId));

    // Operating hours differ by branch.
    const at0900 = new Date('2026-11-23T09:00:00+05:30').toISOString();
    const at1200 = new Date('2026-11-23T12:00:00+05:30').toISOString();
    const closedA = await apiGet(
      request,
      tenant.token,
      `/availability/check?vehicleId=${carAId}&scheduledAt=${encodeURIComponent(at0900)}&estimatedHours=1`,
    );
    expect(closedA.body?.available).toBe(false);
    expect((closedA.body?.conflicts ?? []).some((c: any) => /operating hours/i.test(c.message))).toBe(true);
    const openA = await apiGet(
      request,
      tenant.token,
      `/availability/check?vehicleId=${carAId}&scheduledAt=${encodeURIComponent(at1200)}&estimatedHours=1`,
    );
    expect(openA.body?.available).toBe(true);
    const openB = await apiGet(
      request,
      tenant.token,
      `/availability/check?vehicleId=${carBId}&scheduledAt=${encodeURIComponent(at0900)}&estimatedHours=1`,
    );
    expect(openB.body?.available).toBe(true);

    // Invoice series follows the branch config.
    const customers = await apiGet(request, tenant.token, '/customers?limit=1');
    const customer = customers.body?.data?.[0];
    expect(customer?._id).toBeTruthy();
    const bookingA = await apiPost(request, tenant.token, '/bookings', {
      bookingType: 'one-way',
      branchId: aId,
      customerId: String(customer._id),
      quoteId: quoteA.body?._id,
      vehicleId: carAId,
      withDriver: true,
      scheduledAt: at1200,
      trip: { pickup: 'Hyderabad', drop: 'Secunderabad' },
    });
    const bookingB = await apiPost(request, tenant.token, '/bookings', {
      bookingType: 'one-way',
      branchId: bId,
      customerId: String(customer._id),
      quoteId: quoteB.body?._id,
      vehicleId: carBId,
      withDriver: true,
      scheduledAt: at1200,
      trip: { pickup: 'Hyderabad', drop: 'Secunderabad' },
    });
    expect([200, 201], JSON.stringify(bookingA.body).slice(0, 500)).toContain(bookingA.status);
    expect([200, 201], JSON.stringify(bookingB.body).slice(0, 500)).toContain(bookingB.status);
    const bA = bookingA.body?._id || bookingA.body?.data?._id;
    const bB = bookingB.body?._id || bookingB.body?.data?._id;
    const invoiceA = await apiPost(request, tenant.token, `/invoices/from-booking/${bA}`, {});
    const invoiceB = await apiPost(request, tenant.token, `/invoices/from-booking/${bB}`, {});
    expect([200, 201]).toContain(invoiceA.status);
    expect([200, 201]).toContain(invoiceB.status);
    expect(String(invoiceA.body?.invoiceNumber)).toMatch(/^CFGA-/);
    expect(String(invoiceB.body?.invoiceNumber)).toMatch(/^CFGB-/);

    // Branch manager cannot read another branch's configuration.
    const rolesRes = await apiGet(request, tenant.token, '/roles');
    const roles = rolesRes.body?.data ?? rolesRes.body ?? [];
    const adminRole = roles.find((r: any) => (r.permissions ?? []).includes('*')) ?? roles[0];
    const staffEmail = `${token}@example.com`;
    const staffPassword = 'BranchCfg@12345';
    const staff = await apiPost(request, tenant.token, '/users', {
      name: `P1 Branch ${token}`,
      email: staffEmail,
      phone: `9${Math.floor(100000000 + Math.random() * 800000000)}`,
      password: staffPassword,
      roleIds: [String(adminRole._id)],
      branchIds: [aId],
      allBranches: false,
      status: 'active',
    });
    expect(staff.status).toBe(201);
    const staffId = staff.body?._id || staff.body?.data?._id;
    try {
      const login = await request.post(`${API_BASE}/auth/login`, {
        data: { email: staffEmail, password: staffPassword },
      });
      expect(login.ok()).toBeTruthy();
      const session = await login.json();
      const own = await apiGet(request, session.accessToken, `/branches/${aId}/config`);
      expect(own.status).toBe(200);
      const other = await apiGet(request, session.accessToken, `/branches/${bId}/config`);
      expect(other.status).toBe(403);
    } finally {
      await apiPatch(request, tenant.token, `/users/${staffId}`, { allBranches: true, branchIds: [] });
      await apiPatch(request, tenant.token, `/users/${staffId}/status`, { status: 'inactive' });
    }

    // Disallowed classes are rejected for the branch.
    const disallowedBus = await apiPost(request, tenant.token, '/vehicles', {
      registrationNumber: `TS09P1BUS${token.slice(-5).toUpperCase()}`.slice(0, 14),
      assetClass: 'bus',
      attrs: {
        seats: 32,
        seatLayout: '2x2',
        ac: true,
        permitType: 'contract',
        gps: true,
        speedGovernor: true,
        conductorRequired: true,
      },
      compliance: {},
      branchId: aId,
    });
    expect(disallowedBus.status).toBe(400);
    expect(String(disallowedBus.body?.message || '')).toMatch(/not enabled for this branch/i);

    // Copy effective config from A to B; unique invoice prefix stays on B.
    const copied = await apiPost(request, tenant.token, `/branches/${bId}/config/copy`, {
      sourceBranchId: aId,
    });
    expect([200, 201]).toContain(copied.status);
    expect(copied.body?.effective?.taxRate).toBe(5);
    expect(copied.body?.effective?.invoicePrefix).toBe('CFGB');

    // Restore branch config and parent link.
    } finally {
      await apiPatch(request, tenant.token, `/branches/${bId}`, { parentBranchId: originalParentB });
      await apiPatch(request, tenant.token, `/branches/${aId}/config`, configPayload(rawA));
      await apiPatch(request, tenant.token, `/branches/${bId}/config`, configPayload(rawB));
      if (cardAId) await apiDelete(request, tenant.token, `/rate-cards/${cardAId}`).catch(() => undefined);
      if (cardBId) await apiDelete(request, tenant.token, `/rate-cards/${cardBId}`).catch(() => undefined);
      if (carAId) await apiDelete(request, tenant.token, `/vehicles/${carAId}`).catch(() => undefined);
      if (carBId) await apiDelete(request, tenant.token, `/vehicles/${carBId}`).catch(() => undefined);
    }
  });
});
