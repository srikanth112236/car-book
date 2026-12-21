import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import { RideZonesService } from './ride-zones.service';

function user(overrides: Partial<AuthUser> = {}): AuthUser {
  return {
    sub: 'user_a',
    email: 'admin@example.com',
    companyId: 'comp_a',
    branchIds: [],
    allBranches: true,
    roleIds: [],
    permissions: ['rides.zones.manage'],
    ...overrides,
  } as AuthUser;
}

function matches(doc: any, filter: Record<string, any>): boolean {
  return Object.entries(filter).every(([key, expected]) => {
    if (key === '$or') return (expected as any[]).some((cond) => matches(doc, cond));
    if (key === '_id') return String(doc._id) === String(expected?.toString?.() ?? expected);
    if (key === 'pincodes') return Array.isArray(doc.pincodes) && doc.pincodes.includes(expected);
    if (key === 'city' && expected && typeof expected === 'object') {
      return new RegExp(expected.$regex, (expected.$options || '').replace('i', 'i')).test(String(doc.city));
    }
    return doc[key] === expected;
  });
}

function queryChain(result: any) {
  const q: any = {
    sort: () => q,
    limit: () => q,
    select: () => q,
    lean: async () => result,
  };
  return q;
}

function buildHarness(rows: any[] = []) {
  const store = rows.map((row) => ({ ...row }));
  const model: any = {
    find: jest.fn((filter: any) => queryChain(store.filter((row) => matches(row, filter)).map((row) => ({ ...row })))),
    findOne: jest.fn((filter: any) => {
      const found = store.find((row) => matches(row, filter));
      const doc: any = found ? { ...found } : null;
      if (doc) doc.save = jest.fn(async () => doc);
      return {
        lean: async () => (doc ? { ...doc } : null),
        then: (resolve: any, reject: any) => Promise.resolve(doc).then(resolve, reject),
      };
    }),
    create: jest.fn(async (payload: any) => {
      const doc: any = { _id: `oid_${store.length + 1}`, ...payload, save: jest.fn(async () => doc) };
      store.push(doc);
      return { ...doc, toObject: () => ({ ...doc }) };
    }),
  };
  const audit = { write: jest.fn(async () => undefined) };
  const service = new RideZonesService(model, audit as any);
  return { service, model, audit, store };
}

const square = {
  type: 'Polygon',
  coordinates: [
    [
      [78.38, 17.4],
      [78.5, 17.4],
      [78.5, 17.5],
      [78.38, 17.5],
      [78.38, 17.4],
    ],
  ],
};

const existingZone = {
  _id: 'zone_id_a',
  zoneId: 'zone_a',
  companyId: 'comp_a',
  name: 'Hyderabad Central',
  city: 'Hyderabad',
  tier: 'tier_1',
  pincodes: ['500032', '500081'],
  polygonGeoJson: square,
  bbox: { minLng: 78.38, minLat: 17.4, maxLng: 78.5, maxLat: 17.5 },
  maxRoadKm: 60,
  enabledVehicleClasses: ['BIKE', 'AUTO', 'CAB_MINI'],
  paymentMethods: ['online', 'cash'],
  serviceHours: { allDay: true, start: '00:00', end: '23:59', timezone: 'Asia/Kolkata' },
  supportCoverageWindow: { allDay: true, start: '00:00', end: '23:59', timezone: 'Asia/Kolkata' },
  fallbackDistanceAllowed: false,
  permitFlags: { bikeTaxi: true, auto: true },
  cancellationPolicy: {
    freeWindowMinutes: 3,
    freeIfDriverNotMovedMinutes: 3,
    customerFeePaise: 0,
    driverPenaltyPaise: 0,
    noShowFeePaise: 0,
  },
  commissionRuleRef: 'marginal_15_12_10_v1',
  minimumSupply: { minOnlineRiders: 10, minVerifiedVehicles: 10, minRidersPerPincode: 1 },
  active: true,
  createdAt: new Date('2026-12-20T00:00:00Z'),
  updatedAt: new Date('2026-12-20T00:00:00Z'),
};

describe('RideZonesService (Phase 1.1)', () => {
  it('creates a zone with validated defaults and writes an audit entry', async () => {
    const { service, model, audit } = buildHarness();
    const out = await service.createZone(user(), {
      name: ' Hyderabad Central ',
      city: 'Hyderabad',
      tier: 'tier_1',
      pincodes: ['500081', '500032'],
    });
    expect(model.create).toHaveBeenCalledTimes(1);
    expect(out).toMatchObject({
      name: 'Hyderabad Central',
      city: 'Hyderabad',
      tier: 'tier_1',
      pincodes: ['500032', '500081'],
      maxRoadKm: 60,
      enabledVehicleClasses: ['BIKE', 'AUTO'],
      paymentMethods: ['online'],
      serviceHours: { allDay: true, start: '00:00', end: '23:59', timezone: 'Asia/Kolkata' },
      supportCoverageWindow: { allDay: true, start: '00:00', end: '23:59', timezone: 'Asia/Kolkata' },
      fallbackDistanceAllowed: false,
      permitFlags: {},
      cancellationPolicy: {
        freeWindowMinutes: 3,
        freeIfDriverNotMovedMinutes: 3,
        customerFeePaise: 0,
        driverPenaltyPaise: 0,
        noShowFeePaise: 0,
      },
      commissionRuleRef: 'marginal_15_12_10_v1',
      minimumSupply: {
        minOnlineRiders: 0,
        minVerifiedVehicles: 0,
        minRidersPerPincode: 0,
        minVerifiedVehiclesPerPincode: 0,
      },
      active: true,
    });
    expect(out.zoneId).toMatch(/^zone_/);
    expect(audit.write).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'comp_a',
        actorId: 'user_a',
        action: 'rides.zone.create',
        entity: 'rides.zone',
        entityId: out.zoneId,
      }),
    );
  });

  it('rejects missing required fields and active zone overlap', async () => {
    const { service, model } = buildHarness([existingZone]);
    await expect(service.createZone(user(), { name: 'X', city: 'Hyderabad', tier: 'tier_1', pincodes: ['500001'] })).rejects.toThrow(
      BadRequestException,
    );
    await expect(service.createZone(user(), { name: 'Hyderabad', city: 'Hyderabad', tier: 'tier_1' })).rejects.toThrow(
      /pincodes/,
    );
    await expect(
      service.createZone(user(), { name: 'Hyderabad 2', city: 'Hyderabad', tier: 'tier_1', pincodes: ['500081'] }),
    ).rejects.toThrow(/Zone overlap/);
    expect(model.create).not.toHaveBeenCalled();

    // Inactive create skips overlap check and is allowed (inactive history/config).
    const inactive = await service.createZone(user(), {
      name: 'Hyderabad 2',
      city: 'Hyderabad',
      tier: 'tier_1',
      pincodes: ['500081'],
      active: false,
    });
    expect(inactive.active).toBe(false);
    expect(model.create).toHaveBeenCalledTimes(1);
  });

  it('scopes list/get/update by tenant and prevents cross-tenant access', async () => {
    const { service } = buildHarness([existingZone, { ...existingZone, _id: 'zone_id_b', zoneId: 'zone_b', companyId: 'comp_b' }]);
    await expect(service.listZones(user({ companyId: '' }))).rejects.toThrow(ForbiddenException);

    const list = await service.listZones(user(), { active: 'active', tier: 'tier_1', city: 'hyderabad' });
    expect(list).toHaveLength(1);
    expect(list[0].zoneId).toBe('zone_a');
    expect(list[0]).not.toHaveProperty('companyId');
    await expect(service.listZones(user(), { pincode: '012345' })).rejects.toThrow(BadRequestException);

    const detail = await service.getZone(user(), 'zone_a');
    expect(detail.zoneId).toBe('zone_a');
    await expect(service.getZone(user({ companyId: 'comp_b' }), 'zone_a')).rejects.toThrow(NotFoundException);
  });

  it('updates fields, re-checks overlap when active and audits before/after', async () => {
    const { service, audit } = buildHarness([existingZone]);
    const updated = await service.updateZone(user(), 'zone_a', {
      name: 'Hyderabad Core',
      enabledVehicleClasses: ['BIKE', 'CAB_MINI'],
      paymentMethods: ['online'],
      minimumSupply: {
        minOnlineRiders: 25,
        minVerifiedVehicles: 20,
        minRidersPerPincode: 2,
        minVerifiedVehiclesPerPincode: 2,
      },
      permitFlags: { bikeTaxi: true },
    });
    expect(updated).toMatchObject({
      zoneId: 'zone_a',
      name: 'Hyderabad Core',
      enabledVehicleClasses: ['BIKE', 'CAB_MINI'],
      paymentMethods: ['online'],
      minimumSupply: {
        minOnlineRiders: 25,
        minVerifiedVehicles: 20,
        minRidersPerPincode: 2,
        minVerifiedVehiclesPerPincode: 2,
      },
      permitFlags: { bikeTaxi: true },
      active: true,
    });
    expect(audit.write).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'rides.zone.update', entityId: 'zone_a', before: expect.anything(), after: expect.anything() }),
    );
    await expect(service.updateZone(user(), 'missing', { name: 'No zone' })).rejects.toThrow(NotFoundException);
    await expect(service.updateZone(user(), 'zone_a', { tier: 'tier_9' })).rejects.toThrow(BadRequestException);

    // Making it active when another active zone overlaps is rejected.
    const overlapHarness = buildHarness([
      { ...existingZone, active: false },
      { ...existingZone, _id: 'zone_id_other', zoneId: 'zone_other', pincodes: ['500081'], active: true },
    ]);
    await expect(overlapHarness.service.updateZone(user(), 'zone_a', { active: true })).rejects.toThrow(/Zone overlap/);
  });

  it('resolves zones for trips with explicit reason codes and maps pincode -> zone', async () => {
    const zoneB = { ...existingZone, _id: 'zone_id_b', zoneId: 'zone_b', pincodes: ['500001'], polygonGeoJson: undefined, bbox: undefined };
    const { service } = buildHarness([existingZone, zoneB]);

    const ok = await service.resolveZoneForTrip(
      { lat: 17.44, lng: 78.44, pincode: '500081' },
      { lat: 17.45, lng: 78.46, pincode: '500032' },
      { companyId: 'comp_a' },
    );
    expect(ok.ok).toBe(true);
    expect(ok.ok && ok.zone.zoneId).toBe('zone_a');
    expect((await service.findZoneForTrip({ lat: 17.44, lng: 78.44, pincode: '500081' }, { lat: 17.45, lng: 78.46, pincode: '500032' }))?.zoneId).toBe('zone_a');

    const pickupOutside = await service.resolveZoneForTrip(
      { lat: 17.44, lng: 78.44, pincode: '560001' },
      { lat: 17.45, lng: 78.46, pincode: '500032' },
    );
    expect(pickupOutside).toMatchObject({ ok: false, reasonCode: 'PICKUP_OUTSIDE_ZONE' });

    const different = await service.resolveZoneForTrip(
      { lat: 17.44, lng: 78.44, pincode: '500081' },
      { lat: 17.45, lng: 78.46, pincode: '500001' },
    );
    expect(different).toMatchObject({ ok: false, reasonCode: 'DIFFERENT_ZONES' });
    expect(!different.ok && different.pickupZone?.zoneId).toBe('zone_a');
    expect(!different.ok && different.dropZone?.zoneId).toBe('zone_b');

    const dropOutside = await service.resolveZoneForTrip(
      { lat: 17.44, lng: 78.44, pincode: '500081' },
      { lat: 17.45, lng: 78.46, pincode: '560001' },
    );
    expect(dropOutside).toMatchObject({ ok: false, reasonCode: 'DROP_OUTSIDE_ZONE' });

    // Coordinates-only without polygon cannot be verified -> pickup outside.
    const noPolygon = buildHarness([{ ...existingZone, polygonGeoJson: undefined, bbox: undefined }]).service;
    expect(
      await noPolygon.resolveZoneForTrip({ lat: 17.44, lng: 78.44 }, { lat: 17.45, lng: 78.46 }),
    ).toMatchObject({ ok: false, reasonCode: 'PICKUP_OUTSIDE_ZONE' });

    const byPincode = await service.resolveZoneByPincode('500081', { companyId: 'comp_a' });
    expect(byPincode?.zoneId).toBe('zone_a');
    expect(await service.resolveZoneByPincode('560001', { companyId: 'comp_a' })).toBeNull();
    expect(await service.resolveZoneByPincode('500081', { companyId: 'comp_b' })).toBeNull();
    await expect(service.resolveZoneByPincode('012345')).rejects.toThrow(BadRequestException);
  });
});
