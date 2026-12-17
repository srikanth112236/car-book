import { test, expect } from '@playwright/test';
import { API_BASE, apiDelete, apiGet, apiPatch, apiPost, loginAs } from './helpers';

test.describe.configure({ timeout: 180_000 });

test.describe('Catalogue booking & pricing guard (P3)', () => {
  test('strict bookability rejects disabled combos on packages, quotes and bookings, and hides disabled packages publicly', async ({ request }) => {
    const platform = await loginAs(request, 'platform');
    const suffix = `${Date.now()}`.slice(-7);
    const businessName = `P3 Guard Rentals ${suffix}`;
    const adminEmail = `e2e.p3guard.${suffix}@example.com`;
    const adminPassword = 'VedaOwner#2026!';
    let tenantId = '';

    try {
      const created = await apiPost(request, platform.token, '/superadmin/tenants', {
        name: businessName,
        adminEmail,
        adminName: 'P3 Guard Owner',
        adminPhone: '9876543210',
        adminPassword,
        planCode: 'starter_single',
      });
      expect(created.status, JSON.stringify(created.body).slice(0, 600)).toBe(201);
      tenantId = String(created.body?.tenant?._id || '');
      const activated = await apiPatch(request, platform.token, `/superadmin/tenants/${tenantId}/activate-subscription`, { days: 7 });
      expect(activated.status).toBe(200);

      const login = await apiPost(request, undefined, '/auth/login', { email: adminEmail, password: adminPassword });
      expect(login.status, JSON.stringify(login.body).slice(0, 400)).toBe(200);
      const token = String(login.body?.accessToken || '');
      expect(token).toBeTruthy();

      // Onboard with a deliberately restricted catalogue:
      // selfDrive = car + local-hourly/daily, airportTransfer = car + airport-pickup only.
      const complete = await apiPost(request, token, '/onboarding/complete', {
        business: { companyName: businessName, city: 'Hyderabad' },
        branch: { name: 'P3 Hub', code: 'P3-01', city: 'Hyderabad' },
        enabledAssetClasses: ['car'],
        rentalModels: ['selfDrive', 'airportTransfer'],
        offerings: [
          {
            rentalModel: 'selfDrive', enabled: true, assetClasses: ['car'], tripTypes: ['local-hourly', 'daily'],
            defaults: { rateUnit: 'day', minUnits: 1, includedKm: 100, deposit: 2000, driverIncluded: false },
          },
          {
            rentalModel: 'airportTransfer', enabled: true, assetClasses: ['car'], tripTypes: ['airport-pickup'],
            defaults: { rateUnit: 'trip', minUnits: 1, includedKm: 40, deposit: 0, driverIncluded: true },
          },
        ],
      });
      expect(complete.status, JSON.stringify(complete.body).slice(0, 500)).toBeLessThan(300);

      const branchesRes = await apiGet(request, token, '/branches');
      const branches = Array.isArray(branchesRes.body) ? branchesRes.body : branchesRes.body?.data ?? [];
      const branchId = String(branches[0]?._id || '');
      expect(branchId).toBeTruthy();
      const settingsRes = await apiGet(request, token, '/settings');
      const companyId = String(settingsRes.body?.companyId || '');
      expect(companyId).toBeTruthy();

      // ---- Packages ----
      const allowedPkg = await apiPost(request, token, '/packages', {
        name: 'Self-drive Sedan Daily', vehicleCategory: 'Sedan', assetClass: 'car', rentalModel: 'selfDrive',
        tripType: 'Daily Rental', hours: 8, km: 100, basePrice: 2499, extraKmRate: 18, extraHourRate: 250,
        driverAllowance: 0, driverPerDay: 0,
      });
      expect(allowedPkg.status, JSON.stringify(allowedPkg.body).slice(0, 400)).toBeLessThan(300);
      expect(String(allowedPkg.body?.rentalModel)).toBe('selfDrive');

      const basePkg = { name: 'Bad Plan', vehicleCategory: 'Sedan', hours: 8, km: 80, basePrice: 1000, extraKmRate: 10, extraHourRate: 100 };
      const disabledModelPkg = await apiPost(request, token, '/packages', {
        ...basePkg, assetClass: 'car', rentalModel: 'wedding', tripType: 'Wedding & Events',
      });
      expect(disabledModelPkg.status).toBe(400);
      expect(String(disabledModelPkg.body?.message || '')).toMatch(/Wedding & events is disabled/);
      const wrongTripPkg = await apiPost(request, token, '/packages', {
        ...basePkg, assetClass: 'car', rentalModel: 'selfDrive', tripType: 'Airport Pickup',
      });
      expect(wrongTripPkg.status).toBe(400);
      expect(String(wrongTripPkg.body?.message || '')).toMatch(/Airport Pickup is not offered for Self-drive rentals/);
      const wrongVehiclePkg = await apiPost(request, token, '/packages', {
        ...basePkg, assetClass: 'bus', rentalModel: 'selfDrive', tripType: 'Daily Rental',
      });
      expect(wrongVehiclePkg.status).toBe(400);
      expect(String(wrongVehiclePkg.body?.message || '')).toMatch(/Bus \/ coach is not enabled for Self-drive rentals/);

      // ---- Quotes ----
      const quoteBase = {
        branchId, vehicleCategory: 'Sedan', assetClass: 'car', bookingType: 'one-way',
        trip: { pickup: 'Hitech City', drop: 'Secunderabad' }, rateUnit: 'day', units: 1,
      };
      const goodQuote = await apiPost(request, token, '/quotes', { ...quoteBase, rentalModel: 'selfDrive', tripType: 'daily' });
      expect(goodQuote.status, JSON.stringify(goodQuote.body).slice(0, 500)).toBeLessThan(300);
      expect(goodQuote.body).toEqual(expect.objectContaining({ rentalModel: 'selfDrive', tripType: 'daily', assetClass: 'car' }));

      const disabledQuote = await apiPost(request, token, '/quotes', { ...quoteBase, rentalModel: 'wedding', tripType: 'event' });
      expect(disabledQuote.status).toBe(400);
      expect(String(disabledQuote.body?.message || '')).toMatch(/Wedding & events is disabled/);
      const wrongTripQuote = await apiPost(request, token, '/quotes', { ...quoteBase, rentalModel: 'airportTransfer', tripType: 'airport-drop' });
      expect(wrongTripQuote.status).toBe(400);
      expect(String(wrongTripQuote.body?.message || '')).toMatch(/Airport Drop is not offered for Airport transfers/);
      const wrongVehicleQuote = await apiPost(request, token, '/quotes', { ...quoteBase, assetClass: 'bus', rentalModel: 'airportTransfer', tripType: 'airport-pickup' });
      expect(wrongVehicleQuote.status).toBe(400);
      expect(String(wrongVehicleQuote.body?.message || '')).toMatch(/Bus \/ coach is not enabled for Airport transfers/);
      const unknownModelQuote = await apiPost(request, token, '/quotes', { ...quoteBase, rentalModel: 'spaceship', tripType: 'daily' });
      expect(unknownModelQuote.status).toBe(400);
      expect(String(unknownModelQuote.body?.message || '')).toMatch(/Unknown rental model 'spaceship'/);

      // ---- Bookings ----
      const bookingBase = {
        branchId, bookingType: 'one-way', assetClass: 'car', trip: { pickup: 'Hitech City', drop: 'Secunderabad' },
        scheduledAt: new Date(Date.now() + 3 * 3600_000).toISOString(), estimatedHours: 4, withDriver: true,
      };
      const disabledBooking = await apiPost(request, token, '/bookings', { ...bookingBase, rentalModel: 'wedding', tripType: 'event' });
      expect(disabledBooking.status).toBe(400);
      expect(String(disabledBooking.body?.message || '')).toMatch(/Wedding & events is disabled/);
      const wrongTripBooking = await apiPost(request, token, '/bookings', { ...bookingBase, rentalModel: 'selfDrive', tripType: 'airport-pickup' });
      expect(wrongTripBooking.status).toBe(400);
      expect(String(wrongTripBooking.body?.message || '')).toMatch(/Airport Pickup is not offered for Self-drive rentals/);

      // ---- Disabling selfDrive blocks new quotes only; existing packages stay visible but disappear publicly ----
      const catalog = await apiGet(request, token, '/service-offerings');
      expect(catalog.status).toBe(200);
      const nextOfferings = catalog.body.offerings.map((o: any) => ({
        rentalModel: o.rentalModel,
        enabled: o.rentalModel === 'airportTransfer',
        assetClasses: o.assetClasses,
        tripTypes: o.tripTypes,
        defaults: o.defaults,
      }));
      const updated = await request.put(`${API_BASE}/service-offerings`, {
        headers: { Authorization: `Bearer ${token}` },
        data: { offerings: nextOfferings },
      });
      expect(updated.status(), JSON.stringify(await updated.text()).slice(0, 400)).toBe(200);

      const afterDisableQuote = await apiPost(request, token, '/quotes', { ...quoteBase, rentalModel: 'selfDrive', tripType: 'daily' });
      expect(afterDisableQuote.status).toBe(400);
      expect(String(afterDisableQuote.body?.message || '')).toMatch(/Self-drive rentals is disabled/);

      const packagesRes = await apiGet(request, token, '/packages/all');
      const packages = Array.isArray(packagesRes.body) ? packagesRes.body : packagesRes.body?.data ?? [];
      expect(packages.find((pkg: any) => pkg.name === 'Self-drive Sedan Daily')).toEqual(expect.objectContaining({ active: true, rentalModel: 'selfDrive' }));

      const availability = await apiGet(request, undefined, `/public/booking/availability?companyId=${encodeURIComponent(companyId)}`);
      expect(availability.status).toBe(200);
      expect((availability.body?.packages ?? []).some((pkg: any) => pkg.name === 'Self-drive Sedan Daily')).toBe(false);
    } finally {
      if (tenantId) {
        await apiDelete(request, platform.token, `/superadmin/tenants/${tenantId}`).catch(() => undefined);
      }
    }
  });
});
