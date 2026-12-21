import { beforeEach, describe, expect, it, vi } from 'vitest';

const apiMock = vi.fn();
vi.mock('@/lib/api-client', () => ({
  api: (...args: any[]) => apiMock(...args),
}));

import {
  newRidesConfigIdempotencyKey,
  ridesConfigApi,
  validateRideZoneCreatePayload,
} from './rides-config.api';

describe('rides admin zone/rate-card/pass config API (Phase 7.3)', () => {
  beforeEach(() => {
    apiMock.mockReset();
    apiMock.mockResolvedValue({});
  });

  it('lists/creates/updates zones and rate cards with idempotency keys', async () => {
    await ridesConfigApi.listZones({ active: 'true', tier: 'tier_1', city: 'Hyderabad', pincode: '500081' });
    expect(apiMock).toHaveBeenLastCalledWith(
      '/admin/rides/zones?active=true&tier=tier_1&city=Hyderabad&pincode=500081',
    );
    const zonePayload = {
      name: 'Hyderabad Central',
      city: 'Hyderabad',
      tier: 'tier_1',
      pincodes: ['500081'],
      enabledVehicleClasses: ['BIKE', 'AUTO'],
      paymentMethods: ['online', 'company_qr'],
      active: true,
    };
    await ridesConfigApi.createZone(zonePayload, 'rides-zone-create-1');
    expect(apiMock).toHaveBeenLastCalledWith('/admin/rides/zones', {
      method: 'POST',
      headers: { 'Idempotency-Key': 'rides-zone-create-1' },
      body: zonePayload,
    });
    await ridesConfigApi.updateZone('zone/1', { active: false }, 'rides-zone-update-1');
    expect(apiMock).toHaveBeenLastCalledWith('/admin/rides/zones/zone%2F1', {
      method: 'PATCH',
      headers: { 'Idempotency-Key': 'rides-zone-update-1' },
      body: { active: false },
    });

    await ridesConfigApi.listRateCards({ zoneId: 'zone_a', vehicleClass: 'BIKE', active: 'active' });
    expect(apiMock).toHaveBeenLastCalledWith(
      '/admin/rides/rate-cards?zoneId=zone_a&vehicleClass=BIKE&active=active',
    );
    await ridesConfigApi.getRateCard('rc_1', 2);
    expect(apiMock).toHaveBeenLastCalledWith('/admin/rides/rate-cards/rc_1?version=2');
    await ridesConfigApi.createRateCard({ baseFarePaise: 3000, perKmPaise: 1200, minFarePaise: 4000 }, 'rides-rate-card-1');
    expect(apiMock).toHaveBeenLastCalledWith('/admin/rides/rate-cards', {
      method: 'POST',
      headers: { 'Idempotency-Key': 'rides-rate-card-1' },
      body: { baseFarePaise: 3000, perKmPaise: 1200, minFarePaise: 4000 },
    });
    await ridesConfigApi.updateRateCard('rc_1', { active: false }, 'rides-rate-card-lifecycle-1', 2);
    expect(apiMock).toHaveBeenLastCalledWith('/admin/rides/rate-cards/rc_1?version=2', {
      method: 'PATCH',
      headers: { 'Idempotency-Key': 'rides-rate-card-lifecycle-1' },
      body: { active: false },
    });
  });

  it('reads the env-managed pass config and validates zone creation', async () => {
    await ridesConfigApi.getPassConfig();
    expect(apiMock).toHaveBeenLastCalledWith('/admin/rides/pass/config');
    expect(newRidesConfigIdempotencyKey('rides-zone-update')).toMatch(/^rides-zone-update-.+/);
    expect(
      validateRideZoneCreatePayload({
        name: 'Zone A',
        city: 'Hyderabad',
        tier: 'tier_1',
        pincodes: ['500081'],
        enabledVehicleClasses: ['BIKE'],
        paymentMethods: ['online'],
        maxRoadKm: 60,
      }),
    ).toEqual({ ok: true });
    expect(
      validateRideZoneCreatePayload({
        name: 'Zone A',
        city: 'Hyderabad',
        tier: 'tier_1',
        pincodes: ['bad'],
        enabledVehicleClasses: ['BIKE'],
        paymentMethods: ['online'],
      }),
    ).toEqual({ ok: false, error: 'Pincodes must be valid 6-digit Indian PINs' });
  });
});
