import 'reflect-metadata';
import { BadRequestException } from '@nestjs/common';
import { HTTP_CODE_METADATA, METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { DeliveryAddressService } from '../address/delivery-address.service';
import { DeliveryDistanceService } from '../address/delivery-distance.service';
import { DeliveryServiceabilityController } from './delivery-serviceability.controller';
import { DeliveryServiceabilityService } from './delivery-serviceability.service';
import {
  DELIVERY_VEHICLE_CAPACITY,
  checkProhibitedParcel,
  eligibleDeliveryVehicleClasses,
  parcelMeasurements,
  vehicleClassCapacityFits,
} from './serviceability-rules';

const PICKUP_BLR = { pincode: '560001', locality: 'MG Road' };
const DROP_BLR = { pincode: '560034', locality: 'Koramangala' };
const BLR_POLYGON = {
  type: 'Polygon',
  coordinates: [[[77.4, 12.8], [77.8, 12.8], [77.8, 13.2], [77.4, 13.2], [77.4, 12.8]]],
};

function parcel(overrides: Record<string, any> = {}) {
  return {
    category: 'small_parcel',
    description: 'Books and documents',
    weightKg: 2,
    dimensionsCm: { lengthCm: 20, widthCm: 15, heightCm: 10 },
    prohibitedAttestation: true,
    ...overrides,
  };
}

function serviceInput(overrides: Record<string, any> = {}) {
  return {
    pickup: PICKUP_BLR,
    drop: DROP_BLR,
    parcel: parcel(),
    ...overrides,
  };
}

function zone(overrides: Record<string, any> = {}) {
  return {
    zoneId: 'zone_blr',
    companyId: 'comp_a',
    name: 'Bengaluru Urban (pilot)',
    city: 'Bengaluru',
    pincodes: ['560001', '560034'],
    maxRoadKm: 40,
    vehicleClasses: ['2W', '3W'],
    cutoffTime: '21:00',
    timezone: 'Asia/Kolkata',
    active: true,
    allowApproximateDistance: false,
    ...overrides,
  };
}

function zoneModel(zones: any[]) {
  return {
    find: jest.fn((filter: Record<string, any> = {}) => ({
      lean: async () =>
        zones.filter((row) => {
          if (filter.active !== undefined && Boolean(row.active) !== Boolean(filter.active)) return false;
          if (filter.companyId !== undefined && String(row.companyId) !== String(filter.companyId)) return false;
          return true;
        }),
    })),
  };
}

function setup(
  options: {
    zones?: any[];
    provider?: any;
    route?: (input: any) => Promise<any>;
    noProvider?: boolean;
    envKeywords?: string;
  } = {},
) {
  const zones = options.zones ?? [zone()];
  const defaultRoute = async () => ({
    distanceKm: 6.5,
    durationMin: 18,
    approximate: false,
    provider: 'fake-provider',
    source: 'fake-road',
  });
  const routeFn = options.provider?.route ?? jest.fn(options.route ?? defaultRoute);
  const provider = options.noProvider
    ? undefined
    : options.provider
      ? { ...options.provider, route: routeFn }
      : { name: 'fake-provider', live: true, devMode: false, route: routeFn };
  const distance = new DeliveryDistanceService(provider ? ({ routing: provider } as any) : undefined);
  const model = zoneModel(zones);
  const service = new DeliveryServiceabilityService(model as any, new DeliveryAddressService(), distance);
  return { service, model, routeFn };
}

describe('delivery serviceability rules: capacity + prohibited guard (Chunk 2.3)', () => {
  it('computes parcel volume/dimension measurements and vehicle-class capacity fit', () => {
    const small = parcel();
    expect(parcelMeasurements(small)).toEqual({ weightKg: 2, volumeCbm: 0.003, maxDimensionCm: 20 });
    expect(eligibleDeliveryVehicleClasses(['2W', '3W'], undefined, small)).toEqual(['2W', '3W']);
    expect(eligibleDeliveryVehicleClasses(['2W', '3W'], ['3W'], small)).toEqual(['3W']);

    // 2W cap is 20kg: 50kg fits 3W only.
    const heavy = parcel({ weightKg: 50 });
    expect(vehicleClassCapacityFits('2W', heavy)).toBe(false);
    expect(vehicleClassCapacityFits('3W', heavy)).toBe(true);
    expect(eligibleDeliveryVehicleClasses(['2W', '3W', 'TEMPO'], ['2W', '3W', 'TEMPO'], heavy)).toEqual(['3W', 'TEMPO']);

    // Volume and max dimension limits apply as well.
    const bulky = parcel({ weightKg: 5, dimensionsCm: { lengthCm: 100, widthCm: 100, heightCm: 100 } });
    expect(eligibleDeliveryVehicleClasses(['2W', '3W'], undefined, bulky)).toEqual(['3W']);
    const long = parcel({ weightKg: 5, dimensionsCm: { lengthCm: 200, widthCm: 10, heightCm: 10 } });
    expect(eligibleDeliveryVehicleClasses(['2W', '3W'], undefined, long)).toEqual(['3W']);
    // Canonical class order is preserved and unknown/duplicate classes ignored.
    expect(eligibleDeliveryVehicleClasses(['TRUCK', '2W', '2W'], undefined, small)).toEqual(['2W', 'TRUCK']);
    expect(DELIVERY_VEHICLE_CAPACITY['2W'].maxWeightKg).toBe(20);
  });

  it('requires prohibited attestation and flags provisional description keywords with env override', () => {
    expect(checkProhibitedParcel(parcel(), {})).toEqual({ allowed: true, flags: [] });
    expect(checkProhibitedParcel(parcel({ prohibitedAttestation: false }), {})).toEqual({
      allowed: false,
      flags: ['ATTESTATION_REQUIRED'],
    });
    const dangerous = checkProhibitedParcel(parcel({ description: 'Contains explosive material' }), {});
    expect(dangerous).toEqual({ allowed: false, flags: ['PROHIBITED_DESCRIPTION'] });
    const both = checkProhibitedParcel(
      parcel({ prohibitedAttestation: false, description: 'live animal transport' }),
      {},
    );
    expect(both.flags).toEqual(['ATTESTATION_REQUIRED', 'PROHIBITED_DESCRIPTION']);
    // Env override replaces the provisional list.
    expect(
      checkProhibitedParcel(parcel({ description: 'contains explosive material' }), {
        DELIVERY_PROHIBITED_KEYWORDS: 'radioactive',
      }),
    ).toEqual({ allowed: true, flags: [] });
    expect(
      checkProhibitedParcel(parcel({ description: 'radioactive sample' }), {
        DELIVERY_PROHIBITED_KEYWORDS: 'radioactive, toxic',
      }),
    ).toEqual({ allowed: false, flags: ['PROHIBITED_DESCRIPTION'] });
  });
});

describe('DeliveryServiceabilityService (Chunk 2.3)', () => {
  it('returns serviceable true with road distance, ETA range, zones, confidence and eligible classes', async () => {
    const { service, routeFn } = setup();
    const result = await service.check(serviceInput());
    expect(routeFn).toHaveBeenCalledWith({
      origin: { lat: expect.any(Number), lng: expect.any(Number) },
      destination: { lat: expect.any(Number), lng: expect.any(Number) },
    });
    expect(result).toEqual(
      expect.objectContaining({
        serviceable: true,
        distanceKm: 6.5,
        durationMin: 18,
        approximate: false,
        distanceSource: 'fake-provider',
        eligibleVehicleClasses: ['2W', '3W'],
        prohibitedCheck: { allowed: true, flags: [] },
        pickupZoneId: 'zone_blr',
        dropZoneId: 'zone_blr',
        addressConfidence: 0.85,
        etaMinMinutes: 18,
        etaMaxMinutes: 22,
      }),
    );
    expect(result.reasonCode).toBeUndefined();
    expect(result.warnings?.join(' ')).toMatch(/approximate pincode-centroid/);
  });

  it('enforces strictly <= 40 km road distance (39.9 / 40.0 accepted, 40.1 rejected)', async () => {
    const { service, routeFn } = setup();
    routeFn.mockResolvedValueOnce({ distanceKm: 39.9, durationMin: 80, approximate: false, provider: 'fake' });
    const within = await service.check(serviceInput());
    expect(within).toEqual(
      expect.objectContaining({ serviceable: true, distanceKm: 39.9, eligibleVehicleClasses: ['2W', '3W'] }),
    );

    routeFn.mockResolvedValueOnce({ distanceKm: 40.0, durationMin: 81, approximate: false, provider: 'fake' });
    const exact = await service.check(serviceInput());
    expect(exact).toEqual(expect.objectContaining({ serviceable: true, distanceKm: 40, etaMinMinutes: 81 }));

    routeFn.mockResolvedValueOnce({ distanceKm: 40.1, durationMin: 82, approximate: false, provider: 'fake' });
    const outside = await service.check(serviceInput());
    expect(outside).toEqual(
      expect.objectContaining({
        serviceable: false,
        reasonCode: 'OUTSIDE_SERVICE_RADIUS',
        distanceKm: 40.1,
        durationMin: 82,
        eligibleVehicleClasses: [],
        pickupZoneId: 'zone_blr',
        dropZoneId: 'zone_blr',
      }),
    );
  });

  it('filters eligible vehicle classes by weight/volume/dimension capacity and zone intersection', async () => {
    const { service } = setup();
    const heavy = await service.check(serviceInput({ parcel: parcel({ weightKg: 50 }) }));
    expect(heavy).toEqual(expect.objectContaining({ serviceable: true, eligibleVehicleClasses: ['3W'] }));

    const tooHeavy = await service.check(serviceInput({ parcel: parcel({ weightKg: 500 }) }));
    expect(tooHeavy).toEqual(
      expect.objectContaining({
        serviceable: false,
        reasonCode: 'NO_ELIGIBLE_VEHICLE_CLASS',
        eligibleVehicleClasses: [],
        distanceKm: 6.5,
      }),
    );

    const bulky = await service.check(
      serviceInput({ parcel: parcel({ weightKg: 5, dimensionsCm: { lengthCm: 100, widthCm: 100, heightCm: 100 } }) }),
    );
    expect(bulky.eligibleVehicleClasses).toEqual(['3W']);

    // Zone class config gates eligibility: pickup 2W/3W, drop 3W only -> 3W.
    const crossZone = setup({
      zones: [
        zone(),
        zone({ zoneId: 'zone_drop', name: 'Drop zone', pincodes: ['560100'], vehicleClasses: ['3W'] }),
      ],
    });
    const cross = await crossZone.service.check(serviceInput({ drop: { pincode: '560100', locality: 'Whitefield' } }));
    expect(cross).toEqual(
      expect.objectContaining({
        serviceable: true,
        pickupZoneId: 'zone_blr',
        dropZoneId: 'zone_drop',
        eligibleVehicleClasses: ['3W'],
      }),
    );
  });

  it('rejects prohibited/missing attestation before routing and surfaces flags', async () => {
    const { service, routeFn } = setup();
    const missing = await service.check(serviceInput({ parcel: parcel({ prohibitedAttestation: false }) }));
    expect(missing).toEqual(
      expect.objectContaining({
        serviceable: false,
        reasonCode: 'PROHIBITED_ITEM',
        approximate: false,
        distanceSource: 'not-evaluated',
        eligibleVehicleClasses: [],
        prohibitedCheck: { allowed: false, flags: ['ATTESTATION_REQUIRED'] },
      }),
    );
    expect(routeFn).not.toHaveBeenCalled();

    const keyword = await service.check(serviceInput({ parcel: parcel({ description: 'sealed explosive compound' }) }));
    expect(keyword).toEqual(
      expect.objectContaining({
        serviceable: false,
        reasonCode: 'PROHIBITED_ITEM',
        prohibitedCheck: { allowed: false, flags: ['PROHIBITED_DESCRIPTION'] },
      }),
    );
    expect(routeFn).not.toHaveBeenCalled();
  });

  it('returns clear zone reasons for pickup/drop outside zones, polygon coverage, and company scope', async () => {
    const { service, routeFn } = setup();
    const pickupOutside = await service.check(serviceInput({ pickup: { pincode: '110001', locality: 'Connaught Place' } }));
    expect(pickupOutside).toEqual(
      expect.objectContaining({
        serviceable: false,
        reasonCode: 'PICKUP_OUTSIDE_SERVICE_ZONE',
        eligibleVehicleClasses: [],
        distanceSource: 'not-evaluated',
      }),
    );
    expect(pickupOutside.pickupZoneId).toBeUndefined();
    expect(routeFn).not.toHaveBeenCalled();

    const dropOutside = await service.check(serviceInput({ drop: { pincode: '110001', locality: 'Connaught Place' } }));
    expect(dropOutside).toEqual(
      expect.objectContaining({
        serviceable: false,
        reasonCode: 'DROP_OUTSIDE_SERVICE_ZONE',
        pickupZoneId: 'zone_blr',
        eligibleVehicleClasses: [],
      }),
    );
    expect(dropOutside.dropZoneId).toBeUndefined();

    // Polygon coverage allows a valid PIN not explicitly listed if its centroid is inside the zone polygon.
    const polygonOnly = setup({ zones: [zone({ pincodes: ['560034'], polygonGeoJson: BLR_POLYGON })] });
    const coveredByPolygon = await polygonOnly.service.check(serviceInput());
    expect(coveredByPolygon).toEqual(
      expect.objectContaining({ serviceable: true, pickupZoneId: 'zone_blr', dropZoneId: 'zone_blr' }),
    );

    // Company-scoped lookup excludes another tenant's zone; cross-company drop is not eligible.
    const otherCompanyDrop = setup({
      zones: [
        zone(),
        zone({ zoneId: 'zone_other', companyId: 'comp_b', pincodes: ['560100'] }),
      ],
    });
    const crossCompany = await otherCompanyDrop.service.check(
      serviceInput({ drop: { pincode: '560100', locality: 'Whitefield' } }),
    );
    expect(crossCompany).toEqual(expect.objectContaining({ serviceable: false, reasonCode: 'DROP_OUTSIDE_SERVICE_ZONE' }));
    const scopedOut = await otherCompanyDrop.service.check(serviceInput(), { companyId: 'comp_b' });
    expect(scopedOut).toEqual(expect.objectContaining({ serviceable: false, reasonCode: 'PICKUP_OUTSIDE_SERVICE_ZONE' }));
    const scopedIn = await setup({ zones: [zone({ companyId: 'comp_b' })] }).service.check(serviceInput(), {
      companyId: 'comp_b',
    });
    expect(scopedIn).toEqual(expect.objectContaining({ serviceable: true, pickupZoneId: 'zone_blr' }));
  });

  it('fails closed with ROUTING_UNAVAILABLE when provider fails/absent and approximation is not allowed', async () => {
    const failing = setup({
      provider: {
        name: 'live-fake',
        live: true,
        devMode: false,
        route: jest.fn(async () => {
          throw new Error('road service down');
        }),
      },
    });
    const unavailable = await failing.service.check(serviceInput());
    expect(unavailable).toEqual(
      expect.objectContaining({
        serviceable: false,
        reasonCode: 'ROUTING_UNAVAILABLE',
        approximate: false,
        distanceSource: 'routing-unavailable',
        eligibleVehicleClasses: [],
        pickupZoneId: 'zone_blr',
        dropZoneId: 'zone_blr',
        addressConfidence: 0.85,
      }),
    );
    expect(unavailable.distanceKm).toBeUndefined();

    const noProvider = setup({ noProvider: true });
    expect(await noProvider.service.check(serviceInput())).toEqual(
      expect.objectContaining({ serviceable: false, reasonCode: 'ROUTING_UNAVAILABLE' }),
    );
  });

  it('allows labelled approximate fallback only when the zone flag allowApproximateDistance is enabled', async () => {
    const failing = {
      name: 'live-fake',
      live: true,
      devMode: false,
      route: jest.fn(async () => {
        throw new Error('road service down');
      }),
    };
    const allowedZones = [
      zone({ allowApproximateDistance: true }),
    ];
    const allowed = await setup({ zones: allowedZones, provider: failing }).service.check(serviceInput());
    expect(allowed).toEqual(
      expect.objectContaining({
        serviceable: true,
        approximate: true,
        distanceSource: 'haversine-fallback',
        pickupZoneId: 'zone_blr',
        dropZoneId: 'zone_blr',
      }),
    );
    expect(allowed.distanceKm).toBeGreaterThan(6);
    expect(allowed.distanceKm).toBeLessThan(12);
    expect(allowed.warnings?.join(' ')).toMatch(/approximate pincode-centroid/);

    // If either endpoint zone disallows approximation, fail closed.
    const mixedZones = [
      zone({ allowApproximateDistance: true }),
      zone({ zoneId: 'zone_drop', pincodes: ['560100'], allowApproximateDistance: false }),
    ];
    const mixed = await setup({ zones: mixedZones, provider: failing }).service.check(
      serviceInput({ drop: { pincode: '560100', locality: 'Whitefield' } }),
    );
    expect(mixed).toEqual(expect.objectContaining({ serviceable: false, reasonCode: 'ROUTING_UNAVAILABLE' }));
  });

  it('accepts the deterministic dev routing adapter labelled approximate even when zone flag is false', async () => {
    const devProvider = {
      name: 'dev-haversine',
      live: false,
      devMode: true,
      route: jest.fn(async () => ({
        distanceKm: 6.5,
        durationMin: 18,
        approximate: true,
        source: 'dev-haversine',
        provider: 'dev-haversine',
      })),
    };
    const result = await setup({ provider: devProvider }).service.check(serviceInput());
    expect(result).toEqual(
      expect.objectContaining({
        serviceable: true,
        distanceKm: 6.5,
        approximate: true,
        distanceSource: 'haversine-dev',
      }),
    );
    expect(devProvider.route).toHaveBeenCalledTimes(1);
  });

  it('uses the lower of pickup/drop address confidence and validates malformed requests clearly', async () => {
    const { service } = setup();
    const explicit = await service.check(
      serviceInput({
        pickup: { ...PICKUP_BLR, geo: { lat: 12.975, lng: 77.6 } },
        drop: { ...DROP_BLR, geo: { lat: 12.935, lng: 77.624 } },
      }),
    );
    expect(explicit.addressConfidence).toBe(0.95);
    const mixed = await service.check(
      serviceInput({ drop: { ...DROP_BLR, geo: { lat: 12.935, lng: 77.624 } } }),
    );
    expect(mixed.addressConfidence).toBe(0.85);

    await expect(service.check(null as any)).rejects.toThrow(/request body is required/);
    await expect(service.check(serviceInput({ pickup: undefined }))).rejects.toThrow(/pickup address is required/);
    await expect(service.check(serviceInput({ drop: {} }))).rejects.toThrow(/drop: pincode/);
    await expect(service.check(serviceInput({ pickup: { pincode: '560001', city: 'Mumbai' } }))).rejects.toThrow(
      /pickup: city 'Mumbai' does not match pincode 560001/,
    );
    await expect(service.check(serviceInput({ parcel: parcel({ weightKg: 0 }) }))).rejects.toThrow(/parcel\.weightKg/);
    await expect(service.check(serviceInput({ parcel: parcel({ dimensionsCm: { lengthCm: 0, widthCm: 10, heightCm: 10 } }) }))).rejects.toThrow(
      /dimensionsCm\.lengthCm/,
    );
    const measured = service.parcelMeasurements(parcel() as any);
    expect(measured).toEqual({ weightKg: 2, volumeCbm: 0.003, maxDimensionCm: 20 });
  });
});

describe('DeliveryServiceabilityController contract (Chunk 2.3)', () => {
  it('exposes POST /public/marketplace/delivery/serviceability with HTTP 200, no auth, and delegates', async () => {
    expect(Reflect.getMetadata(PATH_METADATA, DeliveryServiceabilityController)).toBe('public/marketplace/delivery');
    const fn = DeliveryServiceabilityController.prototype.check;
    expect(Reflect.getMetadata(PATH_METADATA, fn)).toBe('serviceability');
    expect(Reflect.getMetadata(METHOD_METADATA, fn)).toBe(1); // RequestMethod.POST
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, fn)).toBe(200);

    const service = { check: jest.fn(async () => ({ serviceable: true, eligibleVehicleClasses: ['2W'] })) };
    const controller = new DeliveryServiceabilityController(service as any);
    const dto: any = serviceInput();
    await expect(controller.check(dto, 'comp_a')).resolves.toEqual({ serviceable: true, eligibleVehicleClasses: ['2W'] });
    expect(service.check).toHaveBeenCalledWith(dto, { companyId: 'comp_a' });
    await controller.check(dto, undefined);
    expect(service.check).toHaveBeenLastCalledWith(dto, { companyId: undefined });
  });
});
