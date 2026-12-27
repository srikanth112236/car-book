import { RideZonesService } from './ride-zones.service';

function makeService() {
  const zonesData = [
    {
      zoneId: 'z_near',
      companyId: 'comp_1',
      name: 'Hitec City',
      city: 'Hyderabad',
      tier: 'tier_1',
      active: true,
      pincodes: ['500081'],
      enabledVehicleClasses: ['AUTO', 'CAB'],
      paymentMethods: ['cash', 'online'],
      maxRoadKm: 25,
    },
    {
      zoneId: 'z_mid',
      companyId: 'comp_1',
      name: 'Gachibowli',
      city: 'Hyderabad',
      tier: 'tier_1',
      active: true,
      pincodes: ['500032'],
      enabledVehicleClasses: ['AUTO'],
      paymentMethods: ['online'],
      maxRoadKm: 20,
    },
    {
      zoneId: 'z_far',
      companyId: 'comp_1',
      name: 'Vizag Central',
      city: 'Visakhapatnam',
      tier: 'tier_2',
      active: true,
      pincodes: ['530001'],
      enabledVehicleClasses: ['CAB'],
      paymentMethods: ['cash'],
      maxRoadKm: 30,
    },
    {
      zoneId: 'z_far2',
      companyId: 'comp_1',
      name: 'Bangalore Core',
      city: 'Bengaluru',
      tier: 'tier_1',
      active: true,
      pincodes: ['560001'],
      enabledVehicleClasses: ['CAB'],
      paymentMethods: ['online'],
      maxRoadKm: 35,
    },
  ];

  const centroids = [
    { pincode: '500081', lat: 17.4435, lng: 78.3772 },
    { pincode: '500032', lat: 17.4401, lng: 78.3489 },
    { pincode: '530001', lat: 17.6868, lng: 83.2185 },
    { pincode: '560001', lat: 12.9716, lng: 77.5946 },
  ];

  const demandRows: any[] = [];
  const ridesRows = [
    {
      companyId: 'comp_1',
      zoneId: 'z_mid',
      status: 'searching_driver',
      createdAt: new Date(Date.now() - 90_000),
    },
    {
      companyId: 'comp_1',
      zoneId: 'z_mid',
      status: 'completed',
      createdAt: new Date(Date.now() - 3600_000),
      fareSnapshot: { totalChargePaise: 12000 },
    },
    {
      companyId: 'comp_1',
      zoneId: 'z_mid',
      status: 'completed',
      createdAt: new Date(Date.now() - 7200_000),
      fareSnapshot: { totalChargePaise: 18000 },
    },
  ];
  const availRows = [
    { companyId: 'comp_1', status: 'online', zoneIds: ['z_mid'] },
    { companyId: 'comp_1', status: 'online', zoneIds: ['z_mid'] },
  ];

  const collection = (name: string) => {
    if (name === 'pincodecentroids') {
      return {
        find: (filter: any) => ({
          toArray: async () => {
            const set = new Set(filter?.pincode?.$in ?? []);
            return centroids.filter((c) => set.has(c.pincode));
          },
        }),
        findOne: async (filter: any) => centroids.find((c) => c.pincode === filter?.pincode) ?? null,
      };
    }
    if (name === 'zone_demand_requests') {
      return {
        updateOne: async (filter: any, update: any) => {
          const idx = demandRows.findIndex(
            (r) =>
              r.companyId === filter.companyId &&
              r.userId === filter.userId &&
              r.pincode === filter.pincode,
          );
          if (idx >= 0) {
            Object.assign(demandRows[idx], update.$set);
          } else {
            demandRows.push({ ...(update.$setOnInsert ?? {}), ...(update.$set ?? {}) });
          }
        },
        countDocuments: async (filter: any) =>
          demandRows.filter(
            (r) => r.companyId === filter.companyId && r.pincode === filter.pincode,
          ).length,
      };
    }
    if (name === 'rides') {
      return {
        find: (filter: any) => ({
          toArray: async () =>
            ridesRows.filter((r) => {
              if (r.companyId !== filter.companyId) return false;
              if (typeof filter.status === 'string') return r.status === filter.status;
              if (filter.status?.$in) return filter.status.$in.includes(r.status);
              return true;
            }),
        }),
      };
    }
    if (name === 'rideravailability') {
      return {
        find: (filter: any) => ({
          toArray: async () =>
            availRows.filter(
              (a) => a.companyId === filter.companyId && a.status === filter.status,
            ),
        }),
      };
    }
    return { find: () => ({ toArray: async () => [] }) };
  };

  const zonesModel: any = {
    find: () => ({ lean: async () => zonesData }),
    db: { collection },
  };
  const audit: any = { write: jest.fn(async () => undefined) };
  return new RideZonesService(zonesModel, audit);
}

describe('RideZonesService out-of-zone & nearby-demand APIs', () => {
  it('returns serviceable=false with top 3 nearest active zones sorted by Haversine distance', async () => {
    const svc = makeService();
    const res = await svc.checkPublicServiceability({
      companyId: 'comp_1',
      lat: 17.445,
      lng: 78.38,
      pincode: '500999',
    });
    expect(res.serviceable).toBe(false);
    expect(res.nearestZones).toHaveLength(3);
    expect(res.nearestZones.map((z) => z.zoneId)).toEqual(['z_near', 'z_mid', 'z_far2']);
    expect(res.nearestZones[0].distanceKm!).toBeLessThan(res.nearestZones[1].distanceKm!);
    expect(res.nearestZones[1].distanceKm!).toBeLessThan(res.nearestZones[2].distanceKm!);
  });

  it('deduplicates zone demand requests per companyId + userId + pincode', async () => {
    const svc = makeService();
    const first = await svc.recordZoneDemandRequest(
      { companyId: 'comp_1', userId: 'u_1', customerId: 'c_1' },
      { pincode: '500999', city: 'Warangal' },
    );
    expect(first).toEqual({ saved: true, pincode: '500999', requestCount: 1 });

    // Same user submits again -> still 1 unique rider.
    const dup = await svc.recordZoneDemandRequest(
      { companyId: 'comp_1', userId: 'u_1', customerId: 'c_1' },
      { pincode: '500999', city: 'Warangal' },
    );
    expect(dup).toEqual({ saved: true, pincode: '500999', requestCount: 1 });

    // Second unique user -> count becomes 2.
    const second = await svc.recordZoneDemandRequest(
      { companyId: 'comp_1', userId: 'u_2', customerId: 'c_2' },
      { pincode: '500999', city: 'Warangal' },
    );
    expect(second).toEqual({ saved: true, pincode: '500999', requestCount: 2 });
  });

  it('returns real MongoDB counts and honest peakHint when searchingRidesCount is 0', async () => {
    const svc = makeService();
    const res = await svc.getNearbyDemandForRider('comp_1', { lat: 17.445, lng: 78.38 });
    expect(res.zones[0].zoneId).toBe('z_mid');
    expect(res.zones[0].searchingRidesCount).toBe(1);
    expect(res.zones[0].oldestWaitSec).toBeGreaterThanOrEqual(80);
    expect(res.zones[0].onlinePilotsCount).toBe(2);
    expect(res.zones[0].medianFarePaise).toBe(18000);
    expect(res.zones[0].peakHint).toBe('1 rider waiting now');

    const quiet = res.zones.find((z) => z.zoneId === 'z_near')!;
    expect(quiet.searchingRidesCount).toBe(0);
    expect(quiet.onlinePilotsCount).toBe(0);
    expect(quiet.medianFarePaise).toBeUndefined();
    expect(quiet.peakHint).toMatch(/Quiet right now/i);
  });
});
