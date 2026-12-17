import { test, expect } from '@playwright/test';
import { apiDelete, apiGet, apiPatch, apiPost, loginAs } from './helpers';

test.describe.configure({ timeout: 180_000 });

test.describe('Dedicated rental-model flows (P4)', () => {
  test('wedding, tour, corporate, staff-route and monthly flows support packages, quotes with dedicated trip details and recurring templates', async ({ request }) => {
    const platform = await loginAs(request, 'platform');
    const suffix = `${Date.now()}`.slice(-7);
    const businessName = `P4 Flows Rentals ${suffix}`;
    const adminEmail = `e2e.p4flows.${suffix}@example.com`;
    const adminPassword = 'VedaOwner#2026!';
    let tenantId = '';

    try {
      const created = await apiPost(request, platform.token, '/superadmin/tenants', {
        name: businessName, adminEmail, adminName: 'P4 Flows Owner', adminPhone: '9876543210',
        adminPassword, planCode: 'starter_single',
      });
      expect(created.status, JSON.stringify(created.body).slice(0, 600)).toBe(201);
      tenantId = String(created.body?.tenant?._id || '');
      const activated = await apiPatch(request, platform.token, `/superadmin/tenants/${tenantId}/activate-subscription`, { days: 7 });
      expect(activated.status).toBe(200);

      const login = await apiPost(request, undefined, '/auth/login', { email: adminEmail, password: adminPassword });
      expect(login.status).toBe(200);
      const token = String(login.body?.accessToken || '');
      expect(token).toBeTruthy();

      const complete = await apiPost(request, token, '/onboarding/complete', {
        business: { companyName: businessName, city: 'Hyderabad' },
        branch: { name: 'P4 Hub', code: 'P4-01', city: 'Hyderabad' },
        enabledAssetClasses: ['car', 'bus'],
        rentalModels: ['wedding', 'tourPackage', 'corporate', 'busStaff', 'monthlySubscription'],
        offerings: [
          { rentalModel: 'wedding', enabled: true, assetClasses: ['car', 'bus'], tripTypes: ['event'], defaults: { rateUnit: 'day', minUnits: 1 } },
          { rentalModel: 'tourPackage', enabled: true, assetClasses: ['car'], tripTypes: ['tour'], defaults: { rateUnit: 'day', minUnits: 1 } },
          { rentalModel: 'corporate', enabled: true, assetClasses: ['car'], tripTypes: ['corporate-daily'], defaults: { rateUnit: 'day', minUnits: 1 } },
          { rentalModel: 'busStaff', enabled: true, assetClasses: ['bus'], tripTypes: ['staff-route'], defaults: { rateUnit: 'day', minUnits: 1 } },
          { rentalModel: 'monthlySubscription', enabled: true, assetClasses: ['car'], tripTypes: ['monthly'], defaults: { rateUnit: 'month', minUnits: 1 } },
        ],
      });
      expect(complete.status, JSON.stringify(complete.body).slice(0, 500)).toBeLessThan(300);

      const branchesRes = await apiGet(request, token, '/branches');
      const branches = Array.isArray(branchesRes.body) ? branchesRes.body : branchesRes.body?.data ?? [];
      const branchId = String(branches[0]?._id || '');
      expect(branchId).toBeTruthy();

      // ---- Packages per dedicated model ----
      const basePkg = { hours: 8, km: 100, basePrice: 4999, extraKmRate: 20, extraHourRate: 300 };
      const packageDefs = [
        { name: 'Sedan Wedding & Events', vehicleCategory: 'Sedan', assetClass: 'car', rentalModel: 'wedding', tripType: 'Wedding & Events' },
        { name: 'Sedan Tour Package', vehicleCategory: 'Sedan', assetClass: 'car', rentalModel: 'tourPackage', tripType: 'Tour Package' },
        { name: 'Sedan Corporate Daily', vehicleCategory: 'Sedan', assetClass: 'car', rentalModel: 'corporate', tripType: 'Corporate Daily' },
        { name: 'Bus Staff Route', vehicleCategory: 'Bus', assetClass: 'bus', rentalModel: 'busStaff', tripType: 'Staff Route', hours: 12, km: 120, basePrice: 6999 },
        { name: 'Sedan Monthly Subscription', vehicleCategory: 'Sedan', assetClass: 'car', rentalModel: 'monthlySubscription', tripType: 'Monthly Subscription', hours: 720, km: 1000, basePrice: 49999 },
      ];
      for (const def of packageDefs) {
        const res = await apiPost(request, token, '/packages', { ...basePkg, ...def });
        expect(res.status, `${def.name}: ${JSON.stringify(res.body).slice(0, 300)}`).toBeLessThan(300);
        expect(res.body).toEqual(expect.objectContaining({ rentalModel: def.rentalModel, tripType: def.tripType }));
      }
      const wrongClassPkg = await apiPost(request, token, '/packages', {
        ...basePkg, name: 'Car Staff Route', vehicleCategory: 'Sedan', assetClass: 'car', rentalModel: 'busStaff', tripType: 'Staff Route',
      });
      expect(wrongClassPkg.status).toBe(400);
      expect(String(wrongClassPkg.body?.message || '')).toMatch(/Car is not enabled for Bus & staff transport/);

      // ---- Quotes with dedicated trip-detail payloads ----
      const base = { branchId, bookingType: 'one-way', vehicleCategory: 'Sedan', assetClass: 'car', rateUnit: 'day', units: 1 };
      const eventQuote = await apiPost(request, token, '/quotes', {
        ...base, rentalModel: 'wedding', tripType: 'event',
        trip: { pickup: 'Hitech City', drop: 'HITEX Exhibition Centre', eventVenue: '  HITEX Exhibition Centre  ', guestCount: '150.9' },
      });
      expect(eventQuote.status, JSON.stringify(eventQuote.body).slice(0, 400)).toBeLessThan(300);
      expect(eventQuote.body.trip).toEqual(expect.objectContaining({ eventVenue: 'HITEX Exhibition Centre', guestCount: 150, pickup: 'Hitech City' }));

      const tourQuote = await apiPost(request, token, '/quotes', {
        ...base, rentalModel: 'tourPackage', tripType: 'tour',
        trip: { pickup: 'Hyderabad', drop: 'Warangal', itinerary: 'Day 1 Hyderabad city · Day 2 Warangal fort' },
      });
      expect(tourQuote.status, JSON.stringify(tourQuote.body).slice(0, 400)).toBeLessThan(300);
      expect(tourQuote.body.trip.itinerary).toContain('Warangal');

      const corporateQuote = await apiPost(request, token, '/quotes', {
        ...base, rentalModel: 'corporate', tripType: 'corporate-daily',
        trip: { pickup: 'Hitech City office', drop: 'Client office', poNumber: 'PO-2026-0042', costCentre: 'ENG-OPS' },
      });
      expect(corporateQuote.status, JSON.stringify(corporateQuote.body).slice(0, 400)).toBeLessThan(300);
      expect(corporateQuote.body.trip).toEqual(expect.objectContaining({ poNumber: 'PO-2026-0042', costCentre: 'ENG-OPS' }));

      const staffQuote = await apiPost(request, token, '/quotes', {
        ...base, vehicleCategory: 'Bus', assetClass: 'bus', rentalModel: 'busStaff', tripType: 'staff-route',
        trip: {
          pickup: 'Miyapur', drop: 'Hitech City', routeName: 'Miyapur – Hitech City morning shift',
          manifest: [{ name: 'Asha' }], passengers: 1,
        },
      });
      expect(staffQuote.status, JSON.stringify(staffQuote.body).slice(0, 400)).toBeLessThan(300);
      expect(staffQuote.body.trip.routeName).toBe('Miyapur – Hitech City morning shift');

      const monthlyQuote = await apiPost(request, token, '/quotes', {
        ...base, rentalModel: 'monthlySubscription', tripType: 'monthly',
        trip: { pickup: 'Home', drop: 'Office' },
      });
      expect(monthlyQuote.status, JSON.stringify(monthlyQuote.body).slice(0, 400)).toBeLessThan(300);
      expect(monthlyQuote.body).toEqual(expect.objectContaining({ rentalModel: 'monthlySubscription', tripType: 'monthly' }));

      // ---- Staff-route recurring series keeps dedicated flow config ----
      const series = await apiPost(request, token, '/recurring-bookings', {
        name: 'Morning Staff Route', frequency: 'weekly', interval: 1, count: 1,
        startAt: new Date(Date.now() + 24 * 3600_000).toISOString(), generateNow: false, branchId,
        template: {
          bookingType: 'one-way', assetClass: 'bus', rentalModel: 'busStaff', tripType: 'staff-route',
          trip: { pickup: 'Miyapur', drop: 'Hitech City', routeName: 'Miyapur – Hitech City morning shift' },
        },
      });
      expect(series.status, JSON.stringify(series.body).slice(0, 400)).toBeLessThan(300);
      expect(series.body).toEqual(expect.objectContaining({
        name: 'Morning Staff Route', frequency: 'weekly',
        template: expect.objectContaining({
          rentalModel: 'busStaff', tripType: 'staff-route',
          trip: expect.objectContaining({ routeName: 'Miyapur – Hitech City morning shift' }),
        }),
      }));
    } finally {
      if (tenantId) {
        await apiDelete(request, platform.token, `/superadmin/tenants/${tenantId}`).catch(() => undefined);
      }
    }
  });
});
