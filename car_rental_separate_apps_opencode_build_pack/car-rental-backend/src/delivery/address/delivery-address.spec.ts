import 'reflect-metadata';
import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import {
  DELIVERY_AVG_SPEED_KPH_DEFAULT,
  DELIVERY_ROAD_FACTOR_DEFAULT,
  deliveryRoadFallbackOptions,
  estimateHaversineRoad,
  pincodeStraightLineDistance,
  resolvePincodePoint,
  straightLineMeasurement,
} from './distance-primitives';
import { DeliveryDistanceService } from './delivery-distance.service';
import { DeliveryAddressService } from './delivery-address.service';
import { DeliveryAddressModule } from './delivery-address.module';

const BLR = { lat: 12.9716, lng: 77.5946 };
const DEL = { lat: 28.6139, lng: 77.209 };

function fakeProviders(provider: any) {
  return { routing: provider } as any;
}

describe('delivery distance primitives + Haversine sanity (Chunk 2.2)', () => {
  it('computes straight-line distances, explicitly labelled not road distance', () => {
    const blrDel = straightLineMeasurement(BLR, DEL);
    expect(blrDel.distanceKm).toBeGreaterThan(1700);
    expect(blrDel.distanceKm).toBeLessThan(1800);
    expect(blrDel).toEqual({ distanceKm: expect.any(Number), approximate: true, basis: 'straight-line-haversine' });
    expect(straightLineMeasurement(BLR, BLR).distanceKm).toBe(0);
    expect(() => straightLineMeasurement({ lat: 95, lng: 77 }, DEL)).toThrow(BadRequestException);
  });

  it('resolves pincode centroids with India Post metadata and clear invalid/unknown errors', () => {
    const blr = resolvePincodePoint('560001');
    expect(blr).toEqual(
      expect.objectContaining({
        pincode: '560001',
        city: 'Bengaluru',
        state: 'Karnataka',
        stateCode: 'KA',
        district: 'Bengaluru Urban',
        precision: 'post-office',
        accuracyKm: 1,
        source: 'indiapin-indi-post',
      }),
    );
    expect(blr.geo.lat).toBeGreaterThan(12.8);
    expect(blr.geo.lat).toBeLessThan(13.2);
    expect(blr.h3r9).toBeTruthy();
    expect(() => resolvePincodePoint('012345')).toThrow(/6-digit Indian PIN/);
    expect(() => resolvePincodePoint('56000')).toThrow(/6-digit Indian PIN/);
    expect(() => resolvePincodePoint('999999')).toThrow(/Unknown pincode 999999/);
    expect(() => resolvePincodePoint(undefined)).toThrow(/6-digit Indian PIN/);
  });

  it('known pincode distance sanity checks (centroid straight-line km)', () => {
    const blrDelhi = pincodeStraightLineDistance('560001', '110001');
    expect(blrDelhi.distanceKm).toBeGreaterThan(1700);
    expect(blrDelhi.distanceKm).toBeLessThan(1790);
    expect(blrDelhi).toEqual(expect.objectContaining({ approximate: true, basis: 'straight-line-centroid' }));
    expect(blrDelhi.from.city).toBe('Bengaluru');
    expect(blrDelhi.to.city).toBe('New Delhi');

    const mumDelhi = pincodeStraightLineDistance('400001', '110001');
    expect(mumDelhi.distanceKm).toBeGreaterThan(1120);
    expect(mumDelhi.distanceKm).toBeLessThan(1210);

    const blrChennai = pincodeStraightLineDistance('560001', '600001');
    expect(blrChennai.distanceKm).toBeGreaterThan(280);
    expect(blrChennai.distanceKm).toBeLessThan(305);

    const blrLocal = pincodeStraightLineDistance('560001', '560034');
    expect(blrLocal.distanceKm).toBeGreaterThan(5);
    expect(blrLocal.distanceKm).toBeLessThan(9);
    expect(pincodeStraightLineDistance('560001', '560001').distanceKm).toBe(0);
    expect(() => pincodeStraightLineDistance('560001', '999999')).toThrow(/Unknown toPincode 999999/);
  });

  it('Haversine road estimate fallback is labelled, deterministic and env-configurable', () => {
    const fallback = estimateHaversineRoad(BLR, { lat: 12.9816, lng: 77.5946 });
    expect(fallback).toEqual(
      expect.objectContaining({
        approximate: true,
        source: 'haversine-fallback',
        basis: 'haversine-road-estimate',
        fallbackUsed: true,
      }),
    );
    expect(fallback.distanceKm).toBeCloseTo(fallback.straightLineKm * DELIVERY_ROAD_FACTOR_DEFAULT, 1);
    expect(fallback.durationMin).toBeGreaterThanOrEqual(3);
    expect(estimateHaversineRoad(BLR, BLR)).toEqual(expect.objectContaining({ distanceKm: 0, durationMin: 0 }));
    const custom = estimateHaversineRoad(BLR, { lat: 12.9816, lng: 77.5946 }, { roadFactor: 1.5, avgSpeedKph: 30 });
    expect(custom.distanceKm).toBeCloseTo(custom.straightLineKm * 1.5, 1);
    expect(custom.durationMin).toBe(Math.max(3, Math.round((custom.distanceKm / 30) * 60)));
    const opts = deliveryRoadFallbackOptions({ DELIVERY_ROAD_ETA_FACTOR: '1.4', DELIVERY_AVG_SPEED_KPH: '25' });
    expect(opts).toEqual({ roadFactor: 1.4, avgSpeedKph: 25 });
    expect(deliveryRoadFallbackOptions({ DELIVERY_ROAD_ETA_FACTOR: '0', DELIVERY_AVG_SPEED_KPH: '999' })).toEqual({
      roadFactor: DELIVERY_ROAD_FACTOR_DEFAULT,
      avgSpeedKph: DELIVERY_AVG_SPEED_KPH_DEFAULT,
    });
  });
});

describe('DeliveryDistanceService routing adapter (Chunk 2.2)', () => {
  it('falls back to labelled Haversine road estimate when no provider is available', async () => {
    const service = new DeliveryDistanceService();
    const route = await service.route(BLR, { lat: 12.9816, lng: 77.5946 });
    expect(route).toEqual(
      expect.objectContaining({
        approximate: true,
        source: 'haversine-fallback',
        basis: 'haversine-road-estimate',
        fallbackUsed: true,
      }),
    );
    expect(route.distanceKm).toBeGreaterThan(route.straightLineKm);
    expect(route.durationMin).toBeGreaterThanOrEqual(3);

    const pincodeRoute = await service.routePincodes('560001', '560034');
    expect(pincodeRoute).toEqual(
      expect.objectContaining({
        from: expect.objectContaining({ pincode: '560001', city: 'Bengaluru' }),
        to: expect.objectContaining({ pincode: '560034', city: 'Bengaluru' }),
        approximate: true,
        source: 'haversine-fallback',
      }),
    );
    expect(pincodeRoute.straightLineKm).toBeGreaterThan(5);
    expect(pincodeRoute.straightLineKm).toBeLessThan(9);
  });

  it('uses a live routing provider for road distance/duration, honouring env override for fallback only', async () => {
    const route = jest.fn(async () => ({
      distanceKm: 18.456,
      durationMin: 34.2,
      approximate: false,
      source: 'fake-road',
      provider: 'fake-provider',
    }));
    const service = new DeliveryDistanceService(fakeProviders({ name: 'fake-provider', live: true, devMode: false, route }));
    const measured = await service.route(BLR, { lat: 13.05, lng: 77.65 }, { allowApproximate: false });
    expect(route).toHaveBeenCalledWith({ origin: BLR, destination: { lat: 13.05, lng: 77.65 } });
    expect(measured).toEqual(
      expect.objectContaining({
        distanceKm: 18.46,
        durationMin: 34,
        approximate: false,
        source: 'fake-provider',
        provider: 'fake-provider',
        basis: 'provider-road',
        fallbackUsed: false,
      }),
    );
    expect(measured.straightLineKm).toBeLessThan(measured.distanceKm);
  });

  it('uses the deterministic dev adapter outside production but labels it approximate', async () => {
    const route = jest.fn(async () => ({
      distanceKm: 4.2,
      durationMin: 11,
      approximate: true,
      source: 'dev-haversine',
      provider: 'dev-haversine',
    }));
    const service = new DeliveryDistanceService(fakeProviders({ name: 'dev-haversine', live: false, devMode: true, route }));
    const measured = await service.route(BLR, { lat: 12.98, lng: 77.60 });
    expect(measured).toEqual(
      expect.objectContaining({ approximate: true, basis: 'dev-approx-road', fallbackUsed: false, source: 'dev-haversine' }),
    );
    expect(route).toHaveBeenCalledTimes(1);
  });

  it('fails closed with ROUTING_PROVIDER_UNAVAILABLE when allowApproximate=false and provider is absent/approximate/failing', async () => {
    const noProvider = new DeliveryDistanceService();
    await expect(noProvider.route(BLR, DEL, { allowApproximate: false })).rejects.toBeInstanceOf(ServiceUnavailableException);
    await expect(noProvider.route(BLR, DEL, { allowApproximate: false })).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'ROUTING_PROVIDER_UNAVAILABLE' }),
    });

    const devProvider = {
      name: 'dev-haversine',
      live: false,
      devMode: true,
      route: jest.fn(async () => ({ distanceKm: 4.2, durationMin: 11, approximate: true, provider: 'dev-haversine' })),
    };
    const devService = new DeliveryDistanceService(fakeProviders(devProvider));
    // Dev adapter is explicitly allowed by D2 outside production, but stays labelled approximate.
    await expect(devService.route(BLR, DEL, { allowApproximate: false })).resolves.toEqual(
      expect.objectContaining({ approximate: true, basis: 'dev-approx-road', source: 'dev-haversine' }),
    );

    const failing = { name: 'live', live: true, devMode: false, route: jest.fn(async () => { throw new Error('provider timeout'); }) };
    const liveService = new DeliveryDistanceService(fakeProviders(failing));
    await expect(liveService.route(BLR, DEL, { allowApproximate: false })).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'ROUTING_PROVIDER_UNAVAILABLE' }),
    });
    // With default allowApproximate=true a provider failure returns the labelled fallback.
    const fallback = await liveService.route(BLR, DEL);
    expect(fallback).toEqual(expect.objectContaining({ approximate: true, source: 'haversine-fallback', fallbackUsed: true }));
  });

  it('falls back on malformed provider results, honours env options, and excludes invalid coords', async () => {
    const bad = { name: 'bad', live: true, devMode: false, route: jest.fn(async () => ({ distanceKm: -5, durationMin: 10, approximate: false, provider: 'bad' })) };
    const service = new DeliveryDistanceService(fakeProviders(bad));
    const result = await service.route(BLR, { lat: 12.98, lng: 77.60 }, { env: { DELIVERY_ROAD_ETA_FACTOR: '1.5', DELIVERY_AVG_SPEED_KPH: '30' } });
    expect(result).toEqual(expect.objectContaining({ approximate: true, source: 'haversine-fallback', fallbackUsed: true }));
    expect(result.distanceKm).toBeCloseTo(result.straightLineKm * 1.5, 1);
    expect(result.durationMin).toBe(Math.max(3, Math.round((result.distanceKm / 30) * 60)));
    await expect(service.route({ lat: 999, lng: 77 }, { lat: 12, lng: 77 })).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.routePincodes('560001', 'not-a-pin')).rejects.toThrow(/toPincode must be a valid 6-digit Indian PIN/);
  });
});

describe('DeliveryAddressService capture + confidence validation (Chunk 2.2)', () => {
  const service = new DeliveryAddressService();

  it('resolves pickup/drop pincodes with precision, accuracy, confidence and warnings', () => {
    const blr = service.validateAddress(
      { line1: '  12, MG Road ', locality: 'Ashok Nagar', city: 'Bangalore', state: 'Karnataka', pincode: '560001', contactName: 'Asha', contactPhone: '9876543210', notes: ' Ring bell ' },
      { label: 'pickup' },
    );
    expect(blr).toEqual(
      expect.objectContaining({
        pincode: '560001',
        line1: '12, MG Road',
        locality: 'Ashok Nagar',
        city: 'Bangalore',
        canonicalCity: 'Bengaluru',
        canonicalState: 'Karnataka',
        canonicalStateCode: 'KA',
        district: 'Bengaluru Urban',
        contactName: 'Asha',
        contactPhone: '9876543210',
        notes: 'Ring bell',
        precision: 'post-office',
        source: 'indiapin-indi-post',
        confidence: 0.85,
        confidenceLevel: 'high',
        approximate: true,
        resolvedFrom: 'pincode-centroid',
        accuracyKm: 1,
      }),
    );
    expect(blr.geoJson).toEqual({ type: 'Point', coordinates: [blr.geo.lng, blr.geo.lat] });
    expect(blr.geo.lat).toBeGreaterThan(12.8);
    expect(blr.warnings.join(' ')).toMatch(/approximate pincode-centroid/i);
    expect(blr.displayAddress).toBe('12, MG Road, Ashok Nagar, Bangalore, Karnataka, 560001');
    expect(service.resolveAddress({ pincode: '560001' }).pincode).toBe('560001');
    expect(service.captureAddress({ pincode: '560001' }).pincode).toBe('560001');

    // District/city fallback centroids are accepted with lower confidence + explicit warning.
    const cityFallback = service.validateAddress({ pincode: '121999' });
    expect(cityFallback).toEqual(
      expect.objectContaining({
        precision: 'city',
        confidence: 0.45,
        confidenceLevel: 'low',
        approximate: true,
      }),
    );
    expect(cityFallback.warnings.join(' ')).toMatch(/city fallback centroid/i);
  });

  it('uses an explicit map pin with high confidence and validates pin/pincode consistency', () => {
    const explicit = service.validateAddress({ pincode: '560001', geo: { lat: 12.975, lng: 77.6 }, city: 'Bengaluru' });
    expect(explicit).toEqual(
      expect.objectContaining({
        precision: 'coordinates',
        source: 'explicit-map-pin',
        confidence: 0.95,
        confidenceLevel: 'high',
        approximate: false,
        resolvedFrom: 'geo',
        accuracyKm: 0.05,
        geo: { lat: 12.975, lng: 77.6 },
      }),
    );
    expect(explicit.h3r9).toBeTruthy();

    // Prefix/state fallback centroid is ambiguous unless an explicit pin disambiguates it.
    const ambiguousPin = resolvePincodePoint('122998');
    expect(ambiguousPin.precision).toBe('prefix');
    expect(() => service.validateAddress({ pincode: '122998' })).toThrow(/ambiguous address: pincode 122998 only has a prefix-level centroid/);
    const disambiguated = service.validateAddress({
      pincode: '122998',
      geo: { lat: ambiguousPin.geo.lat + 0.01, lng: ambiguousPin.geo.lng + 0.01 },
    });
    expect(disambiguated.precision).toBe('coordinates');
    expect(disambiguated.resolvedFrom).toBe('geo');
  });

  it('rejects invalid/ambiguous addresses with clear field-specific errors', () => {
    expect(() => service.validateAddress(null, { label: 'pickup' })).toThrow(/pickup: address is required/);
    expect(() => service.validateAddress({ pincode: '56000' }, { label: 'drop' })).toThrow(/drop: pincode must be a valid 6-digit Indian PIN/);
    expect(() => service.validateAddress({ pincode: '999999' }, { label: 'pickup' })).toThrow(/Unknown pickup: pincode 999999/);
    expect(() => service.validateAddress({ pincode: '560001', city: 'Mumbai' })).toThrow(/city 'Mumbai' does not match pincode 560001/);
    expect(() => service.validateAddress({ pincode: '560001', state: 'Maharashtra' })).toThrow(/state 'Maharashtra' does not match pincode 560001/);
    expect(() => service.validateAddress({ pincode: '560001', geo: { lat: 19.076, lng: 72.8777 } })).toThrow(/ambiguous address: map pin is .* km from pincode 560001 centroid/);
    expect(() => service.validateAddress({ pincode: '560001', geo: { lat: 12.97 } })).toThrow(/geo\.lat and geo\.lng must be valid numbers/);
    expect(() => service.validateAddress({ pincode: '560001', geo: { lat: 500, lng: 77 } })).toThrow(/valid lat/);
    expect(() => service.validateAddress({ pincode: '560001', contactPhone: '12345' })).toThrow(/contactPhone must be a 10-digit Indian mobile number/);
  });

  it('validates pickup/drop pairs and exposes straight-line distance honestly', () => {
    const pair = service.validateAddressPair(
      { pincode: '560001', locality: 'MG Road' },
      { pincode: '560034', locality: 'Koramangala' },
    );
    expect(pair).toEqual(
      expect.objectContaining({
        straightLineKm: expect.any(Number),
        distanceKm: expect.any(Number),
        approximate: true,
        basis: 'straight-line-centroid-or-pin',
      }),
    );
    expect(pair.straightLineKm).toBeGreaterThan(5);
    expect(pair.straightLineKm).toBeLessThan(9);
    expect(pair.pickup.pincode).toBe('560001');
    expect(pair.drop.pincode).toBe('560034');
    expect(() => service.validateAddressPair({ pincode: '560001' }, { pincode: 'bad' })).toThrow(/drop: pincode/);
    // Explicit pins on both ends makes the pair non-approximate.
    const pinPair = service.validateAddressPair(
      { pincode: '560001', geo: { lat: 12.9716, lng: 77.5946 } },
      { pincode: '560034', geo: { lat: 12.9352, lng: 77.6245 } },
    );
    expect(pinPair.approximate).toBe(false);
  });

  it('module exports both services for later chunks', () => {
    const providers = Reflect.getMetadata('providers', DeliveryAddressModule) || [];
    expect(providers).toEqual(expect.arrayContaining([DeliveryDistanceService, DeliveryAddressService]));
    const exportsList = Reflect.getMetadata('exports', DeliveryAddressModule) || [];
    expect(exportsList).toEqual(expect.arrayContaining([DeliveryDistanceService, DeliveryAddressService]));
  });
});
