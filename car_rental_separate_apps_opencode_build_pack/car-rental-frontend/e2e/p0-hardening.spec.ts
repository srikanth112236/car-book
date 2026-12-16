import { test, expect } from '@playwright/test';
import {
  COMPANY_ID,
  apiDelete,
  apiGet,
  apiPatch,
  apiPost,
  auth,
  loginAs,
  randomPhone,
  uniqueToken,
} from './helpers';

const CHECKLIST = {
  odometerKm: 100,
  fuelLevelPct: 80,
  exteriorOk: true,
  documentsOk: true,
};

test.describe.configure({ timeout: 300_000 });

test.describe('P0 hardening regressions', () => {
  test('fresh self-registration pending-payment session keeps /auth/me + refresh usable while workspace APIs stay gated', async ({ request }) => {
    const tag = uniqueToken('p0reg').replace(/[^a-z0-9]/gi, '').slice(-8);
    const email = `e2e.p0.owner.${tag}@example.com`;
    const password = `VedaP0#${tag.slice(0, 4)}!`;
    let tenantId = '';
    try {
      const registered = await apiPost(request, undefined, '/auth/register', {
        name: `E2E P0 Owner ${tag}`,
        email,
        phone: randomPhone(),
        password,
        companyName: `E2E P0 Company ${tag}`,
        website: '',
      });
      expect(registered.status, JSON.stringify(registered.body).slice(0, 500)).toBe(201);
      tenantId = String(registered.body?.tenant?.id || '');
      const companyId = String(registered.body?.tenant?.companyId || '');
      expect(tenantId).toBeTruthy();
      expect(companyId).toBeTruthy();

      const login = await apiPost(request, undefined, '/auth/login', { email, password });
      expect(login.status, JSON.stringify(login.body).slice(0, 500)).toBe(200);
      const token = String(login.body?.accessToken || '');
      const refreshToken = String(login.body?.refreshToken || '');
      expect(token).toBeTruthy();
      expect(refreshToken).toBeTruthy();

      // Previously 403: the lifecycle guard compared /api/v1/... paths against
      // un-prefixed whitelist entries and locked pending-payment users out of /auth/me.
      const me = await apiGet(request, token, '/auth/me');
      expect(me.status, JSON.stringify(me.body).slice(0, 400)).toBe(200);
      expect(me.body?.email).toBe(email.toLowerCase());
      expect(me.body?.tenantStatus).toBe('trial_pending_payment');

      const refreshed = await apiPost(request, undefined, '/auth/refresh', { refreshToken });
      expect(refreshed.status, JSON.stringify(refreshed.body).slice(0, 400)).toBe(200);
      const newToken = String(refreshed.body?.accessToken || '');
      expect(newToken).toBeTruthy();
      const meAfterRefresh = await apiGet(request, newToken, '/auth/me');
      expect(meAfterRefresh.status).toBe(200);

      const subscription = await apiGet(request, newToken, '/saas/my-subscription');
      expect(subscription.status, JSON.stringify(subscription.body).slice(0, 400)).toBe(200);
      const entitlements = await apiGet(request, newToken, '/saas/entitlements');
      expect(entitlements.status).toBe(200);

      // Workspace remains gated until plan payment.
      const bookings = await apiGet(request, newToken, '/bookings?limit=1');
      expect(bookings.status).toBe(403);
      expect(String(bookings.body?.message || '')).toMatch(/awaiting plan payment/i);
    } finally {
      if (tenantId) {
        const platform = await loginAs(request, 'platform');
        await apiDelete(request, platform.token, `/superadmin/tenants/${tenantId}`).catch(() => undefined);
      }
    }
  });

  test('return inspection gate failure is atomic and retryable after deposit release', async ({ request }) => {
    const tag = uniqueToken('p0gate').replace(/[^a-z0-9]/gi, '').slice(-8);
    const owner = await loginAs(request, 'tenant');
    const accountant = await loginAs(request, 'accountant');
    const bookingAgent = await loginAs(request, 'booking');
    let bookingId = '';
    let templateId = '';
    let inspectionId = '';

    try {
      const branches = await apiGet(request, owner.token, '/branches');
      const branchRows = Array.isArray(branches.body) ? branches.body : branches.body?.data ?? [];
      const hsr = branchRows.find((b: any) => /HSR/i.test(String(b.name))) ?? branchRows[0];
      const branchId = String(hsr._id);

      const template = await apiPost(request, owner.token, '/inspections/templates', {
        name: `E2E P0 Gate Template ${tag}`,
        assetClass: 'car',
        version: 'v1',
        active: true,
        items: [
          { key: 'odometerKm', label: 'Odometer', required: true, type: 'number' },
          { key: 'fuelLevelPct', label: 'Fuel level', required: true, type: 'number' },
          { key: 'exteriorOk', label: 'Exterior OK', required: true, type: 'boolean' },
          { key: 'documentsOk', label: 'Documents OK', required: true, type: 'boolean' },
        ],
      });
      expect([200, 201]).toContain(template.status);
      templateId = String((template.body?.data ?? template.body)?._id || '');

      const customer = await apiPost(request, owner.token, '/customers', {
        name: `E2E P0 Gate Customer ${tag}`,
        phone: randomPhone(),
        email: `e2e.p0.gate.${tag}@example.com`,
        branchId,
      });
      expect(customer.status).toBe(201);
      const customerId = String((customer.body?.data ?? customer.body)?._id || '');
      const packages = await apiGet(request, owner.token, `/packages?branchId=${branchId}`);
      const packageRows = Array.isArray(packages.body) ? packages.body : packages.body?.data ?? [];
      const pkg = packageRows[0];
      expect(pkg?._id).toBeTruthy();

      const created = await apiPost(request, owner.token, '/bookings', {
        bookingType: 'one-way',
        branchId,
        customerId,
        assetClass: 'car',
        packageId: String(pkg._id),
        withDriver: false,
        scheduledAt: new Date(Date.now() + 55 * 86_400_000).toISOString(),
        trip: { pickup: 'Bengaluru', drop: 'Mysuru' },
      });
      expect([200, 201], JSON.stringify(created.body).slice(0, 400)).toContain(created.status);
      const booking = created.body?.data ?? created.body;
      bookingId = String(booking?._id || '');
      const total = Number(booking?.pricingSnapshot?.total || 0);
      expect(bookingId).toBeTruthy();
      expect(total).toBeGreaterThan(0);

      const paid = await apiPost(request, accountant.token, '/payments', {
        bookingId,
        amount: total,
        method: 'UPI',
        idempotencyKey: `e2e-p0-gate-pay-${tag}`,
      });
      expect(paid.status, JSON.stringify(paid.body).slice(0, 300)).toBe(201);

      for (const to of ['Ride Started', 'Ride In Progress']) {
        const tr = await apiPost(request, owner.token, `/bookings/${bookingId}/transition`, {
          to,
          clientActionId: `e2e-p0-${to.replace(/\s+/g, '-').toLowerCase()}-${tag}`,
        });
        expect(tr.status, JSON.stringify(tr.body).slice(0, 400)).toBeLessThan(400);
      }

      const held = await apiPost(request, accountant.token, `/bookings/${bookingId}/deposit`, {
        action: 'hold',
        amount: 1000,
        notes: 'E2E P0 gate deposit',
      });
      expect(held.status).toBeLessThan(400);

      const submit = await apiPost(request, owner.token, '/inspections/staff', {
        bookingId,
        type: 'return',
        checklist: CHECKLIST,
        meterReading: 100,
        meterUnit: 'km',
        fuelLevel: 80,
        notes: 'E2E P0 gate return inspection',
        damage: [],
      });
      expect([200, 201], JSON.stringify(submit.body).slice(0, 400)).toContain(submit.status);
      inspectionId = String(submit.body?._id || '');
      expect(inspectionId).toBeTruthy();

      // Approval must fail BEFORE marking the inspection approved.
      const blocked = await apiPost(request, bookingAgent.token, `/inspections/${inspectionId}/approve`, {});
      expect(blocked.status, JSON.stringify(blocked.body).slice(0, 400)).toBe(400);
      expect(String(blocked.body?.message || '')).toMatch(/deposit/i);
      const inspectionsAfterFail = await apiGet(request, owner.token, `/inspections/booking/${bookingId}`);
      expect(inspectionsAfterFail.status).toBe(200);
      const rowsAfterFail: any[] = Array.isArray(inspectionsAfterFail.body)
        ? inspectionsAfterFail.body
        : inspectionsAfterFail.body?.data ?? [];
      expect(rowsAfterFail.find((row: any) => String(row._id) === inspectionId)?.status).toBe('submitted');
      let current = (await apiGet(request, owner.token, `/bookings/${bookingId}`)).body?.data ?? (await apiGet(request, owner.token, `/bookings/${bookingId}`)).body;
      expect(current?.status).toBe('Ride In Progress');
      expect(current?.returnHandover?.status).toBe('submitted');

      const released = await apiPost(request, accountant.token, `/bookings/${bookingId}/deposit`, {
        action: 'release',
        notes: 'E2E P0 gate deposit release',
      });
      expect(released.status).toBeLessThan(400);

      const approved = await apiPost(request, bookingAgent.token, `/inspections/${inspectionId}/approve`, {});
      expect([200, 201], JSON.stringify(approved.body).slice(0, 400)).toContain(approved.status);
      expect(approved.body?.status).toBe('approved');
      current = (await apiGet(request, owner.token, `/bookings/${bookingId}`)).body?.data ?? (await apiGet(request, owner.token, `/bookings/${bookingId}`)).body;
      expect(current?.status).toBe('Completed');
      expect(current?.returnHandover?.status).toBe('approved');
    } finally {
      // Completed bookings are cleaned by the demo artifact cleanup script via
      // the stale test customer/booking linkage; template matches ^E2E too.
    }
  });

  test('entitlements map is branch-aware and matches FeatureGuard enforcement', async ({ request }) => {
    const owner = await loginAs(request, 'tenant');
    const dispatcher = await loginAs(request, 'dispatcher');
    const branch = await loginAs(request, 'branch');
    const branches = await apiGet(request, owner.token, '/branches');
    const branchRows: any[] = Array.isArray(branches.body) ? branches.body : branches.body?.data ?? [];
    const hsr = branchRows.find((b) => /HSR/i.test(String(b.name))) ?? branchRows[0];
    const other = branchRows.find((b) => String(b._id) !== String(hsr._id));
    const hsrId = String(hsr._id);
    const otherId = String(other._id);

    const configBefore = await apiGet(request, owner.token, `/branches/${hsrId}/config`);
    const originalOverrides = configBefore.body?.effective?.featureOverrides ?? undefined;

    try {
      const setOverride = await apiPatch(request, owner.token, `/branches/${hsrId}/config`, {
        featureOverrides: { dispatchDriverDuty: false },
      });
      expect(setOverride.status, JSON.stringify(setOverride.body).slice(0, 400)).toBeLessThan(400);

      const ownerBranch = await apiGet(request, owner.token, `/saas/entitlements?branchId=${hsrId}`);
      expect(ownerBranch.status).toBe(200);
      expect(ownerBranch.body?.branchId).toBe(hsrId);
      expect(ownerBranch.body?.features?.dispatchDriverDuty).toBe(false);
      const ownerGlobal = await apiGet(request, owner.token, '/saas/entitlements');
      expect(ownerGlobal.status).toBe(200);
      expect(ownerGlobal.body?.plan?.code).toBe('gold_multi');
      expect(ownerGlobal.body?.features?.dispatchDriverDuty).toBe(true);
      expect(ownerGlobal.body?.features?.rewards).toBe(true);
      expect(ownerGlobal.body?.features?.referrals).toBe(true);

      const dispatcherBranch = await apiGet(request, dispatcher.token, `/saas/entitlements?branchId=${hsrId}`);
      expect(dispatcherBranch.status).toBe(200);
      expect(dispatcherBranch.body?.features?.dispatchDriverDuty).toBe(false);

      // FeatureGuard uses the same resolver in the Branch Manager's active
      // HSR branch context, so the guarded endpoint follows the branch override.
      const guarded = await apiGet(request, branch.token, '/dispatch/board');
      expect(guarded.status).toBe(403);
      expect(String(guarded.body?.message || '')).toMatch(/dispatchDriverDuty/);

      // Restricted staff cannot ask for another branch's entitlement map.
      const crossBranch = await apiGet(request, branch.token, `/saas/entitlements?branchId=${otherId}`);
      expect(crossBranch.status).toBe(403);
    } finally {
      await apiPatch(request, owner.token, `/branches/${hsrId}/config`, {
        featureOverrides: originalOverrides ?? null,
      }).catch(() => undefined);
    }

    // Restored override: branch map + guarded endpoint are enabled again.
    const restored = await apiGet(request, owner.token, `/saas/entitlements?branchId=${hsrId}`);
    expect(restored.status).toBe(200);
    expect(restored.body?.features?.dispatchDriverDuty).toBe(true);
    const guardedAfter = await apiGet(request, branch.token, '/dispatch/board');
    expect(guardedAfter.status).toBe(200);
  });
});
