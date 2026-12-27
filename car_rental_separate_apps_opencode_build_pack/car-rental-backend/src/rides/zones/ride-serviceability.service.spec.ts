import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { RideServiceabilityService } from './ride-serviceability.service';

const ZONE = {
  zoneId: 'zone_a',
  companyId: 'comp_a',
  maxRoadKm: 60,
  fallbackDistanceAllowed: false,
  enabledVehicleClasses: ['BIKE', 'AUTO'],
};

const ROUTE = {
  distanceKm: 6.25,
  durationMin: 18,
  straightLineKm: 5,
  approximate: false,
  source: 'provider-road',
  provider: 'test',
  basis: 'provider-road',
  fallbackUsed: false,
};

const REQUEST = {
  pickup: { lat: 17.44, lng: 78.44, pincode: '500081', addressLabel: 'Gate 2' },
  drop: { lat: 17.45, lng: 78.46, pincode: '500032' },
};

function buildHarness(options: { zone?: any; resolved?: any; route?: any } = {}) {
  const zone = options.zone === undefined ? ZONE : options.zone;
  const resolution =
    options.resolved !== undefined
      ? options.resolved
      : zone
        ? { ok: true, zone, pickupZone: zone, dropZone: zone }
        : { ok: false, reasonCode: 'PICKUP_OUTSIDE_ZONE' };
  const zones: any = { resolveZoneForTrip: jest.fn(async () => resolution) };
  const distance: any = { route: jest.fn(async () => options.route ?? ROUTE) };
  const service = new RideServiceabilityService(zones, distance);
  return { service, zones, distance };
}

describe('RideServiceabilityService (Phase 1.5)', () => {
  it('returns exact road distance/ETA labelled road when routing provider succeeds', async () => {
    const { service, zones, distance } = buildHarness();
    const res = await service.check(REQUEST, { companyId: 'comp_a', env: {} });
    expect(zones.resolveZoneForTrip).toHaveBeenCalledWith(
      { lat: 17.44, lng: 78.44, pincode: '500081', addressLabel: 'Gate 2' },
      { lat: 17.45, lng: 78.46, pincode: '500032' },
      { companyId: 'comp_a' },
    );
    expect(distance.route).toHaveBeenCalledWith(
      { lat: 17.44, lng: 78.44 },
      { lat: 17.45, lng: 78.46 },
      { allowApproximate: false, env: {} },
    );
    expect(res).toEqual({
      serviceable: true,
      zoneId: 'zone_a',
      distanceKm: 6.25,
      durationMin: 18,
      distanceSource: 'road',
      approximate: false,
      currency: 'INR',
      enabledVehicleClasses: ['BIKE', 'AUTO'],
    });
  });

  it('labels approximate fallback and only allows it when zone.fallbackDistanceAllowed=true', async () => {
    const approxRoute = { ...ROUTE, distanceKm: 5.5, durationMin: 15, approximate: true, source: 'dev-haversine', basis: 'dev-approx-road' };
    const { service, distance } = buildHarness({
      zone: { ...ZONE, fallbackDistanceAllowed: true },
      route: approxRoute,
    });
    const res = await service.check({ ...REQUEST, vehicleClass: 'AUTO' }, { env: { X: '1' } });
    expect(distance.route).toHaveBeenCalledWith(
      { lat: 17.44, lng: 78.44 },
      { lat: 17.45, lng: 78.46 },
      { allowApproximate: true, env: { X: '1' } },
    );
    expect(res).toMatchObject({
      serviceable: true,
      zoneId: 'zone_a',
      distanceKm: 5.5,
      durationMin: 15,
      distanceSource: 'haversine_approx',
      approximate: true,
    });
  });

  it('returns explicit out-of-zone/different-zone reason codes without claiming distance', async () => {
    const pickupOutside = buildHarness({ resolved: { ok: false, reasonCode: 'PICKUP_OUTSIDE_ZONE' } });
    expect(await pickupOutside.service.check(REQUEST, { env: {} })).toEqual({
      serviceable: false,
      reasonCode: 'PICKUP_OUTSIDE_ZONE',
      distanceSource: 'not-evaluated',
      approximate: false,
      currency: 'INR',
      enabledVehicleClasses: [],
    });
    expect(pickupOutside.distance.route).not.toHaveBeenCalled();

    const dropOutside = buildHarness({
      resolved: { ok: false, reasonCode: 'DROP_OUTSIDE_ZONE', pickupZone: { zoneId: 'zone_a' } },
    });
    expect(await dropOutside.service.check(REQUEST, { env: {} })).toMatchObject({
      serviceable: false,
      reasonCode: 'DROP_OUTSIDE_ZONE',
      zoneId: 'zone_a',
      distanceSource: 'not-evaluated',
      approximate: false,
      enabledVehicleClasses: [],
    });

    const different = buildHarness({
      resolved: { ok: false, reasonCode: 'DIFFERENT_ZONES', pickupZone: { zoneId: 'zone_a' }, dropZone: { zoneId: 'zone_b' } },
    });
    expect(await different.service.check(REQUEST, { env: {} })).toMatchObject({
      serviceable: false,
      reasonCode: 'DIFFERENT_ZONES',
      zoneId: 'zone_a',
    });
  });

  it('rejects a vehicle class not enabled in the zone before calling routing', async () => {
    const { service, distance } = buildHarness({ zone: { ...ZONE, enabledVehicleClasses: ['BIKE'] } });
    const res = await service.check({ ...REQUEST, vehicleClass: 'AUTO' }, { env: {} });
    expect(res).toMatchObject({
      serviceable: false,
      reasonCode: 'VEHICLE_CLASS_NOT_ENABLED',
      zoneId: 'zone_a',
      distanceSource: 'not-evaluated',
      approximate: false,
      enabledVehicleClasses: ['BIKE'],
    });
    expect(distance.route).not.toHaveBeenCalled();
  });

  it('fails closed with ROUTING_UNAVAILABLE when provider errors or returns invalid values', async () => {
    const failing = buildHarness();
    failing.distance.route.mockRejectedValueOnce(new ServiceUnavailableException({ code: 'ROUTING_PROVIDER_UNAVAILABLE' }));
    expect(await failing.service.check(REQUEST, { env: {} })).toEqual({
      serviceable: false,
      reasonCode: 'ROUTING_UNAVAILABLE',
      zoneId: 'zone_a',
      distanceSource: 'routing-unavailable',
      approximate: false,
      currency: 'INR',
      enabledVehicleClasses: ['BIKE', 'AUTO'],
    });

    const negative = buildHarness({ route: { ...ROUTE, durationMin: -5 } });
    expect(await negative.service.check(REQUEST, { env: {} })).toMatchObject({
      serviceable: false,
      reasonCode: 'ROUTING_UNAVAILABLE',
      distanceSource: 'routing-unavailable',
    });
    const nan = buildHarness({ route: { ...ROUTE, distanceKm: Number.NaN } });
    expect(await nan.service.check(REQUEST, { env: {} })).toMatchObject({
      serviceable: false,
      reasonCode: 'ROUTING_UNAVAILABLE',
    });
  });

  it('enforces maxRoadKm using road distance (boundary inclusive) and preserves measured labels', async () => {
    const zone = { ...ZONE, maxRoadKm: 10 };
    const over = buildHarness({ zone, route: { ...ROUTE, distanceKm: 10.01, durationMin: 30 } });
    expect(await over.service.check(REQUEST, { env: {} })).toMatchObject({
      serviceable: false,
      reasonCode: 'MAX_ROAD_KM_EXCEEDED',
      zoneId: 'zone_a',
      distanceKm: 10.01,
      durationMin: 30,
      distanceSource: 'road',
      approximate: false,
      enabledVehicleClasses: ['BIKE', 'AUTO'],
    });

    const boundary = buildHarness({ zone, route: { ...ROUTE, distanceKm: 10, durationMin: 30 } });
    expect(await boundary.service.check(REQUEST, { env: {} })).toMatchObject({
      serviceable: true,
      distanceKm: 10,
      distanceSource: 'road',
      approximate: false,
    });

    const approxOver = buildHarness({
      zone: { ...zone, fallbackDistanceAllowed: true },
      route: { ...ROUTE, distanceKm: 12, approximate: true },
    });
    expect(await approxOver.service.check(REQUEST, { env: {} })).toMatchObject({
      serviceable: false,
      reasonCode: 'MAX_ROAD_KM_EXCEEDED',
      distanceSource: 'haversine_approx',
      approximate: true,
    });
  });

  it('rejects requests outside configured IST serviceHours without calling routing', async () => {
    const scheduledZone = {
      ...ZONE,
      serviceHours: { allDay: false, start: '06:00', end: '22:00', timezone: 'Asia/Kolkata' },
    };
    const closed = buildHarness({ zone: scheduledZone });
    // 2026-12-20T20:00:00Z = 01:30 IST (closed)
    const closedRes = await closed.service.check(REQUEST, {
      env: {},
      now: new Date('2026-12-20T20:00:00.000Z'),
    });
    expect(closedRes).toMatchObject({
      serviceable: false,
      reasonCode: 'OUTSIDE_SERVICE_HOURS',
      zoneId: 'zone_a',
      distanceSource: 'not-evaluated',
    });
    expect(closed.distance.route).not.toHaveBeenCalled();

    const open = buildHarness({ zone: scheduledZone });
    // 2026-12-20T05:00:00Z = 10:30 IST (open)
    const openRes = await open.service.check(REQUEST, {
      env: {},
      now: new Date('2026-12-20T05:00:00.000Z'),
    });
    expect(openRes.serviceable).toBe(true);
  });

  it('validates pickup/drop input shape', async () => {
    const { service, zones } = buildHarness();
    await expect(
      service.check({ pickup: { lat: 95, lng: 78 }, drop: REQUEST.drop }, { env: {} }),
    ).rejects.toThrow(BadRequestException);
    await expect(
      service.check({ pickup: REQUEST.pickup, drop: { lat: 17.45, lng: 78.46, pincode: '012345' } }, { env: {} }),
    ).rejects.toThrow(BadRequestException);
    expect(zones.resolveZoneForTrip).not.toHaveBeenCalled();
  });
});
