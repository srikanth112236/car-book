import { BadRequestException } from '@nestjs/common';
import { RideNearbyStatsService } from './ride-nearby-stats.service';

function makeRideModel(rows: any[]) {
  return {
    find: jest.fn(() => ({
      sort: jest.fn(() => ({
        limit: jest.fn(() => ({
          lean: jest.fn().mockResolvedValue(rows),
        })),
      })),
    })),
  } as any;
}

function makeAvailabilityModel(rows: any[]) {
  return {
    find: jest.fn(() => ({
      lean: jest.fn().mockResolvedValue(rows),
    })),
  } as any;
}

describe('RideNearbyStatsService', () => {
  const center = { lat: 12.9716, lng: 77.5946 };

  it('rejects missing or out-of-range coordinates', async () => {
    const service = new RideNearbyStatsService(makeRideModel([]));
    await expect(service.getNearbyStats('cmp_1', undefined, center.lng)).rejects.toThrow(
      BadRequestException,
    );
    await expect(service.getNearbyStats('cmp_1', 999, center.lng)).rejects.toThrow(
      BadRequestException,
    );
    await expect(service.getNearbyStats('cmp_1', center.lat, -181)).rejects.toThrow(
      BadRequestException,
    );
  });

  it('buckets Redis candidates into 500m / 1km / 2km and active rides nearby', async () => {
    const presence = {
      getCandidates: jest.fn().mockResolvedValue([
        { distanceKm: 0.3 },
        { distanceKm: 0.8 },
        { distanceKm: 1.7 },
        { distanceKm: 3.1 },
      ]),
    } as any;

    const rides = makeRideModel([
      { status: 'searching_driver', pickup: { lat: 12.972, lng: 77.595 } },
      { status: 'in_progress', pickup: { lat: 12.973, lng: 77.596 } },
      // Far outside 2 km
      { status: 'searching_driver', pickup: { lat: 13.05, lng: 77.7 } },
    ]);

    const service = new RideNearbyStatsService(rides, undefined, presence);
    const res = await service.getNearbyStats('cmp_1', center.lat, center.lng);

    expect(res.source).toBe('redis');
    expect(res.captains).toEqual({
      within500m: 1,
      within1km: 2,
      within2km: 3,
      totalOnline: 3,
    });
    expect(res.activeRides).toEqual({
      searching: 1,
      inProgress: 1,
      total: 2,
    });
    expect(res.waves).toHaveLength(3);
  });

  it('falls back to Mongo availability when Redis returns null or empty', async () => {
    const presence = {
      getCandidates: jest.fn().mockResolvedValue(null),
    } as any;
    const availabilities = makeAvailabilityModel([
      { lat: 12.9718, lng: 77.5948 }, // ~30 m
      { geo: { type: 'Point', coordinates: [77.602, 12.9716] } }, // ~800 m
    ]);
    const service = new RideNearbyStatsService(makeRideModel([]), availabilities, presence);
    const res = await service.getNearbyStats('cmp_1', center.lat, center.lng);

    expect(res.source).toBe('mongo');
    expect(res.captains.within500m).toBe(1);
    expect(res.captains.within1km).toBe(2);
    expect(res.captains.within2km).toBe(2);
  });

  it('aggregates byVehicleClass and offer reach counts for a searching ride', async () => {
    const presence = {
      getCandidates: jest.fn().mockResolvedValue([
        { presence: { riderId: 'r1' }, distanceKm: 0.3 },
        { presence: { riderId: 'r2' }, distanceKm: 0.7 },
        { presence: { riderId: 'r3' }, distanceKm: 1.2 },
      ]),
    } as any;
    const riders = makeAvailabilityModel([
      { riderId: 'r1', vehicleClasses: ['AUTO'] },
      { riderId: 'r2', vehicleClasses: ['AUTO', 'E_AUTO'] },
      { riderId: 'r3', vehicleClasses: ['BIKE'] },
    ]);
    const offers = makeAvailabilityModel([
      { riderId: 'r1', status: 'sent' },
      { riderId: 'r2', status: 'declined' },
      { riderId: 'r2', status: 'expired' },
    ]);
    const service = new RideNearbyStatsService(
      makeRideModel([]),
      undefined,
      presence,
      riders,
      offers,
    );
    const res = await service.getNearbyStats('cmp_1', center.lat, center.lng, {
      rideId: 'ride_123',
      vehicleClasses: ['AUTO', 'BIKE'],
    });

    expect(res.byVehicleClass).toEqual({ AUTO: 2, E_AUTO: 1, BIKE: 1 });
    expect(res.reach).toEqual({
      rideId: 'ride_123',
      reached: 2,
      activeOffers: 1,
      declined: 1,
      expired: 1,
      accepted: 0,
      poolSize: 3,
    });
  });
});
