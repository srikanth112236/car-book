import 'reflect-metadata';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { PATH_METADATA, METHOD_METADATA } from '@nestjs/common/constants';
import { DeliveryAdminService } from './delivery-admin.service';
import { DeliveryAdminController } from './delivery-admin.controller';
import {
  assertValidCalendarDate,
  assertValidTimeRange,
  computeSlotCutoffAt,
  normalizeZonePincodes,
  normalizeZonePolygon,
  polygonsOverlap,
  timeRangesOverlap,
  zonesOverlap,
} from './zone-geometry';
import { ServiceZoneSchema } from './schemas/service-zone.schema';
import { DeliveryPricingRuleSchema } from './schemas/delivery-pricing-rule.schema';
import { DeliverySlotSchema } from './schemas/delivery-slot.schema';
import { buildDeliveryCollectionSpecs } from '../schemas/delivery-index-manifest';
import { DELIVERY_ROUTES } from '../contracts/delivery-route-manifest';

const user = {
  sub: 'user_1',
  email: 'admin@example.com',
  companyId: 'comp_a',
  role: 'TENANT_ADMIN',
  isTenantAdmin: true,
  branchIds: [],
  allBranches: true,
  roleIds: [],
  permissions: ['*'],
} as any;

function matchesFilter(doc: any, filter: Record<string, any>): boolean {
  if (!filter) return true;
  for (const [key, expected] of Object.entries(filter)) {
    if (key === '$or') {
      if (!(expected as any[]).some((sub) => matchesFilter(doc, sub))) return false;
      continue;
    }
    const actual = doc[key];
    if (expected && typeof expected === 'object' && !(expected instanceof Date) && !Array.isArray(expected)) {
      if ('$regex' in expected) {
        const re = new RegExp(String(expected.$regex), expected.$options || '');
        if (!re.test(String(actual ?? ''))) return false;
        continue;
      }
      if ('$in' in expected) {
        if (!expected.$in.map(String).includes(String(actual))) return false;
        continue;
      }
      if ('$ne' in expected) {
        if (String(actual) === String(expected.$ne)) return false;
        continue;
      }
      if ('$gte' in expected || '$lte' in expected) {
        const time = actual instanceof Date ? actual.getTime() : actual;
        const min = expected.$gte instanceof Date ? expected.$gte.getTime() : expected.$gte;
        const max = expected.$lte instanceof Date ? expected.$lte.getTime() : expected.$lte;
        if (min !== undefined && time < min) return false;
        if (max !== undefined && time > max) return false;
        continue;
      }
    }
    if (Array.isArray(actual)) {
      if (!actual.map(String).includes(String(expected))) return false;
    } else if (String(actual) !== String(expected)) {
      return false;
    }
  }
  return true;
}

function queryOf(input: any[]) {
  let items = [...input];
  const q: any = {
    sort(spec?: Record<string, 1 | -1>) {
      if (spec) {
        const entries = Object.entries(spec);
        items.sort((a, b) => {
          for (const [key, dir] of entries) {
            const av = a[key] instanceof Date ? a[key].getTime() : a[key];
            const bv = b[key] instanceof Date ? b[key].getTime() : b[key];
            if (av === bv) continue;
            return (av > bv ? 1 : -1) * dir;
          }
          return 0;
        });
      }
      return q;
    },
    skip(n: number) {
      items = items.slice(n);
      return q;
    },
    limit(n: number) {
      items = items.slice(0, n);
      return q;
    },
    select() {
      return q;
    },
    lean: async () => items,
  };
  return q;
}

function oneOf(doc: any) {
  return {
    lean: async () => doc,
    then: (resolve: any, reject: any) => Promise.resolve(doc).then(resolve, reject),
  };
}

function fakeModel(prefix: string) {
  const docs: any[] = [];
  let seq = 0;
  const makeDoc = (data: Record<string, any>) => {
    seq += 1;
    const doc: any = {
      _id: `${prefix}_${seq}`,
      createdAt: new Date(Date.UTC(2026, 11, 19, 0, 0, seq)),
      updatedAt: new Date(Date.UTC(2026, 11, 19, 0, 0, seq)),
      ...data,
    };
    doc.save = jest.fn(async () => {
      doc.updatedAt = new Date();
      return doc;
    });
    doc.toObject = () => doc;
    return doc;
  };
  const model: any = {
    docs,
    find: jest.fn((filter: Record<string, any> = {}) => queryOf(docs.filter((doc) => matchesFilter(doc, filter)))),
    findOne: jest.fn((filter: Record<string, any> = {}) => oneOf(docs.find((doc) => matchesFilter(doc, filter)) ?? null)),
    create: jest.fn(async (data: Record<string, any>) => {
      const doc = makeDoc(data);
      docs.push(doc);
      return doc;
    }),
  };
  return model;
}

function freshService() {
  const zones = fakeModel('zone');
  const rules = fakeModel('rule');
  const slots = fakeModel('slot');
  const audit = { write: jest.fn(async () => undefined) };
  const service = new DeliveryAdminService(zones, rules, slots, audit as any);
  return { service, zones, rules, slots, audit };
}

const SQUARE_A = {
  type: 'Polygon',
  coordinates: [[[77.5, 12.9], [77.7, 12.9], [77.7, 13.1], [77.5, 13.1], [77.5, 12.9]]],
};
const SQUARE_B = {
  type: 'Polygon',
  coordinates: [[[77.6, 13.0], [77.8, 13.0], [77.8, 13.2], [77.6, 13.2], [77.6, 13.0]]],
};
const SQUARE_FAR = {
  type: 'Polygon',
  coordinates: [[[78.5, 12.9], [78.7, 12.9], [78.7, 13.1], [78.5, 13.1], [78.5, 12.9]]],
};

const zoneInput = (overrides: Record<string, any> = {}) => ({
  name: 'Bengaluru Urban (pilot)',
  city: 'Bengaluru',
  pincodes: ['560002', '560001', '560001'],
  polygonGeoJson: SQUARE_A,
  maxRoadKm: 40,
  vehicleClasses: ['2W', '3W'],
  cutoffTime: '21:00',
  timezone: 'Asia/Kolkata',
  active: true,
  ...overrides,
});

const ruleInput = (zoneId: string, overrides: Record<string, any> = {}) => ({
  zoneId,
  vehicleClass: '2W',
  baseFare: 30,
  perKm: 12,
  minKm: 1,
  weightSlabs: [
    { upToKg: 5, fee: 20 },
    { upToKg: 2, fee: 10 },
  ],
  volumeSlabs: [{ upToKg: 0.5, fee: 5 }],
  loadingFee: 15,
  helperFee: 25,
  waitingFeePerMin: 2,
  fragileFee: 20,
  coldChainFee: 30,
  nightFee: 25,
  taxPct: 18,
  cancellationPolicy: [
    { stage: 'before_assign', feeType: 'none' },
    { stage: 'after_pickup', feeType: 'percent_base', feeValue: 25 },
  ],
  commissionPct: 10,
  active: true,
  ...overrides,
});

const slotInput = (zoneId: string, overrides: Record<string, any> = {}) => ({
  zoneId,
  date: '2026-12-20',
  startTime: '10:00',
  endTime: '12:00',
  capacity: 20,
  vehicleClasses: ['2W'],
  ...overrides,
});

describe('delivery admin geometry + config validation helpers (Chunk 2.1)', () => {
  it('normalizes PIN lists and validates closed GeoJSON polygons', () => {
    expect(normalizeZonePincodes(['560002', ' 560001 ', '560002'])).toEqual(['560001', '560002']);
    expect(() => normalizeZonePincodes([])).toThrow(BadRequestException);
    expect(() => normalizeZonePincodes(['012345'])).toThrow(BadRequestException);
    expect(() => normalizeZonePincodes(['56000'])).toThrow(BadRequestException);

    const normalized = normalizeZonePolygon(SQUARE_A)!;
    expect(normalized.polygonGeoJson).toEqual(SQUARE_A);
    expect(normalized.bbox).toEqual({ minLng: 77.5, minLat: 12.9, maxLng: 77.7, maxLat: 13.1 });
    const feature = normalizeZonePolygon({ type: 'Feature', properties: {}, geometry: SQUARE_A })!;
    expect(feature.polygonGeoJson).toEqual(SQUARE_A);

    const openRing = { type: 'Polygon', coordinates: [[[77.5, 12.9], [77.7, 12.9], [77.7, 13.1], [77.5, 13.1]]] };
    expect(() => normalizeZonePolygon(openRing)).toThrow(/closed/);
    expect(() => normalizeZonePolygon({ type: 'Polygon', coordinates: [[[77.5, 12.9], [200, 12.9], [77.7, 13.1], [77.5, 12.9]]] })).toThrow(/lng/);
    expect(() => normalizeZonePolygon({ type: 'Polygon', coordinates: [[[77.5, 12.9], [77.5, 12.9], [77.5, 12.9], [77.5, 12.9]]] })).toThrow(/distinct vertices/);
    expect(() =>
      normalizeZonePolygon({ type: 'Polygon', coordinates: [[[77.5, 12.9], [77.52, 12.92], [77.54, 12.94], [77.5, 12.9]]] }),
    ).toThrow(/non-zero area/);
    expect(() => normalizeZonePolygon({ type: 'Point', coordinates: [77.5, 12.9] })).toThrow(/Polygon or MultiPolygon/);
    expect(() => normalizeZonePolygon({ type: 'Polygon', coordinates: [] })).toThrow(BadRequestException);
  });

  it('detects polygon overlap, containment, disjoint polygons and pincode conflicts', () => {
    expect(polygonsOverlap({ polygonGeoJson: SQUARE_A }, { polygonGeoJson: SQUARE_B })).toBe(true);
    expect(polygonsOverlap({ polygonGeoJson: SQUARE_A }, { polygonGeoJson: SQUARE_FAR })).toBe(false);
    const nested = {
      type: 'Polygon',
      coordinates: [[[77.55, 12.95], [77.6, 12.95], [77.6, 13.0], [77.55, 13.0], [77.55, 12.95]]],
    };
    expect(polygonsOverlap({ polygonGeoJson: SQUARE_A }, { polygonGeoJson: nested })).toBe(true);
    const multi = {
      type: 'MultiPolygon',
      coordinates: [SQUARE_A.coordinates, SQUARE_FAR.coordinates],
    };
    expect(polygonsOverlap({ polygonGeoJson: multi }, { polygonGeoJson: SQUARE_B })).toBe(true);
    expect(polygonsOverlap({ polygonGeoJson: multi }, { polygonGeoJson: { type: 'Polygon', coordinates: [[[80, 20], [81, 20], [81, 21], [80, 21], [80, 20]]] } })).toBe(false);

    expect(zonesOverlap({ pincodes: ['560001'], polygonGeoJson: SQUARE_FAR }, { zoneId: 'z1', pincodes: ['560001'], polygonGeoJson: SQUARE_B })).toEqual(
      expect.objectContaining({ overlap: true, reason: expect.stringContaining('Pincode 560001') }),
    );
    expect(zonesOverlap({ pincodes: ['560009'], polygonGeoJson: SQUARE_A }, { zoneId: 'z1', pincodes: ['560010'], polygonGeoJson: SQUARE_B })).toEqual(
      expect.objectContaining({ overlap: true, reason: expect.stringContaining('polygon overlaps') }),
    );
    expect(zonesOverlap({ pincodes: ['560009'], polygonGeoJson: SQUARE_FAR }, { zoneId: 'z1', pincodes: ['560010'], polygonGeoJson: SQUARE_B })).toEqual({
      overlap: false,
    });
  });

  it('validates calendar dates, time ranges and computes slot cutoff in IST', () => {
    expect(assertValidCalendarDate('2026-12-20')).toBe('2026-12-20');
    expect(() => assertValidCalendarDate('2026-02-30')).toThrow(/not a valid calendar date/);
    expect(() => assertValidCalendarDate('20-12-2026')).toThrow(/YYYY-MM-DD/);
    expect(assertValidTimeRange('09:00', '11:30')).toEqual({ startTime: '09:00', endTime: '11:30' });
    expect(() => assertValidTimeRange('11:00', '11:00')).toThrow(/after/);
    expect(() => assertValidTimeRange('12:00', '11:59')).toThrow(/after/);
    expect(timeRangesOverlap('10:00', '12:00', '11:00', '13:00')).toBe(true);
    expect(timeRangesOverlap('10:00', '12:00', '12:00', '14:00')).toBe(false);

    const cutoff = computeSlotCutoffAt('2026-12-20', { cutoffTime: '21:00', timezone: 'Asia/Kolkata' })!;
    expect(cutoff.toISOString()).toBe('2026-12-20T15:30:00.000Z');
    expect(computeSlotCutoffAt('2026-12-20', { cutoffTime: '18:30', timezone: 'UTC' })!.toISOString()).toBe('2026-12-20T18:30:00.000Z');
  });

  it('keeps schema index definitions in sync with the delivery migration manifest', () => {
    const specs = buildDeliveryCollectionSpecs({});
    const byName = (name: string) => specs.find((spec) => spec.name === name)!;
    const check = (schema: any, collection: string) => {
      const actual = new Map<string, any>();
      for (const [key, opts] of schema.indexes()) {
        if (opts?.name) actual.set(opts.name, { key, unique: Boolean(opts.unique) });
      }
      for (const expected of byName(collection).indexes) {
        expect(actual.get(expected.name)).toEqual({ key: expected.key, unique: Boolean(expected.unique) });
      }
    };
    check(ServiceZoneSchema, 'servicezones');
    check(DeliveryPricingRuleSchema, 'deliverypricingrules');
    check(DeliverySlotSchema, 'deliveryslots');
  });
});

describe('delivery admin service zones CRUD (Chunk 2.1)', () => {
  it('creates a normalized zone with defaults and writes an audit entry', async () => {
    const { service, zones, audit } = freshService();
    const zone = await service.createZone(user, zoneInput({ polygonGeoJson: undefined, maxRoadKm: undefined, vehicleClasses: undefined, cutoffTime: undefined, timezone: undefined }) as any);
    expect(zone).toEqual(
      expect.objectContaining({
        zoneId: expect.stringMatching(/^zone_/),
        companyId: 'comp_a',
        name: 'Bengaluru Urban (pilot)',
        city: 'Bengaluru',
        pincodes: ['560001', '560002'],
        maxRoadKm: 40,
        vehicleClasses: ['2W', '3W'],
        cutoffTime: '21:00',
        timezone: 'Asia/Kolkata',
        active: true,
        allowApproximateDistance: false,
      }),
    );
    expect(zones.docs).toHaveLength(1);
    expect(audit.write).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'comp_a',
        actorId: 'user_1',
        action: 'delivery.zone.create',
        entity: 'delivery.serviceZone',
        entityId: zone.zoneId,
      }),
    );
  });

  it('rejects overlapping active zones by pincode or polygon, but allows disjoint / inactive / other-company zones', async () => {
    const { service } = freshService();
    const first = await service.createZone(user, zoneInput() as any);
    await expect(service.createZone(user, zoneInput({ name: 'Overlap pin', pincodes: ['560001', '560099'], polygonGeoJson: undefined }) as any)).rejects.toThrow(
      /Zone overlap: Pincode 560001/,
    );
    await expect(service.createZone(user, zoneInput({ name: 'Overlap polygon', pincodes: ['560099'], polygonGeoJson: SQUARE_B }) as any)).rejects.toThrow(
      /polygon overlaps/,
    );
    // Disjoint polygon + different pincode is accepted.
    const disjoint = await service.createZone(user, zoneInput({ name: 'Far zone', pincodes: ['560099'], polygonGeoJson: SQUARE_FAR }) as any);
    expect(disjoint.zoneId).not.toBe(first.zoneId);
    // Inactive overlapping zone is accepted.
    const inactive = await service.createZone(user, zoneInput({ name: 'Draft overlap', pincodes: ['560001'], active: false }) as any);
    expect(inactive.active).toBe(false);
    // Another tenant can use the same pincodes/polygon.
    const other = await service.createZone({ ...user, companyId: 'comp_b' }, zoneInput() as any);
    expect(other.companyId).toBe('comp_b');

    // Activating the overlapping draft is rejected.
    await expect(service.updateZone(user, inactive.zoneId, { active: true } as any)).rejects.toThrow(/Zone overlap/);
  });

  it('validates zone configuration values strictly', async () => {
    const { service } = freshService();
    await expect(service.createZone(user, zoneInput({ maxRoadKm: 41 }) as any)).rejects.toThrow(/maxRoadKm/);
    await expect(service.createZone(user, zoneInput({ vehicleClasses: [] }) as any)).rejects.toThrow(/at least one/);
    await expect(service.createZone(user, zoneInput({ vehicleClasses: ['TRUCK', 'JCB'] }) as any)).rejects.toThrow(/Unknown vehicleClass/);
    await expect(service.createZone(user, zoneInput({ cutoffTime: '25:00' }) as any)).rejects.toThrow(/cutoffTime/);
    await expect(service.createZone(user, zoneInput({ name: '' }) as any)).rejects.toThrow(/name/);
  });

  it('updates zones with audit before/after and tenant isolation, supports clearing polygon and listing filters', async () => {
    const { service, audit } = freshService();
    const created = await service.createZone(user, zoneInput() as any);
    const updated = await service.updateZone(user, created.zoneId, {
      name: 'Bengaluru Core',
      pincodes: ['560010', '560009'],
      polygonGeoJson: null as any,
      allowApproximateDistance: true,
      cutoffTime: '22:30',
    } as any);
    expect(updated).toEqual(
      expect.objectContaining({
        name: 'Bengaluru Core',
        pincodes: ['560009', '560010'],
        allowApproximateDistance: true,
        cutoffTime: '22:30',
      }),
    );
    expect(updated.polygonGeoJson).toBeUndefined();
    const auditUpdate = (audit.write.mock.calls as any[]).find(([entry]: any[]) => entry.action === 'delivery.zone.update')?.[0];
    expect(auditUpdate).toEqual(
      expect.objectContaining({
        companyId: 'comp_a',
        before: expect.objectContaining({ name: 'Bengaluru Urban (pilot)' }),
        after: expect.objectContaining({ name: 'Bengaluru Core' }),
      }),
    );
    expect(await service.getZone(user, created.zoneId)).toEqual(expect.objectContaining({ zoneId: created.zoneId }));
    await expect(service.getZone({ ...user, companyId: 'comp_b' }, created.zoneId)).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.updateZone({ ...user, companyId: 'comp_b' }, created.zoneId, { name: 'Hijack' } as any)).rejects.toBeInstanceOf(NotFoundException);

    await service.createZone({ ...user, companyId: 'comp_b' }, zoneInput({ name: 'Other tenant zone', city: 'Pune', pincodes: ['411001'], polygonGeoJson: undefined }) as any);
    const all = await service.listZones(user, {});
    expect(all.every((zone: any) => zone.companyId === 'comp_a')).toBe(true);
    const searched = await service.listZones(user, { q: 'Core' });
    expect(searched.map((zone: any) => zone.name)).toEqual(['Bengaluru Core']);
    const inactive = await service.listZones(user, { status: 'inactive' });
    expect(inactive).toEqual([]);
  });
});

describe('delivery admin pricing rules CRUD (Chunk 2.1)', () => {
  it('creates a pricing rule with normalized slabs/fees/defaults and audit', async () => {
    const { service, rules, audit } = freshService();
    const zone = await service.createZone(user, zoneInput() as any);
    const rule = await service.createPricingRule(user, ruleInput(zone.zoneId) as any);
    expect(rule).toEqual(
      expect.objectContaining({
        ruleId: expect.stringMatching(/^rule_/),
        companyId: 'comp_a',
        zoneId: zone.zoneId,
        vehicleClass: '2W',
        baseFare: 30,
        perKm: 12,
        minKm: 1,
        weightSlabs: [
          { upToKg: 2, fee: 10 },
          { upToKg: 5, fee: 20 },
        ],
        loadingFee: 15,
        helperFee: 25,
        waitingFeePerMin: 2,
        fragileFee: 20,
        coldChainFee: 30,
        nightFee: 25,
        taxPct: 18,
        commissionPct: 10,
        active: true,
      }),
    );
    expect(rule.cancellationPolicy).toEqual([
      { stage: 'before_assign', feeType: 'none' },
      { stage: 'after_pickup', feeType: 'percent_base', feeValue: 25 },
    ]);
    expect(rules.docs).toHaveLength(1);
    expect(audit.write).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'delivery.pricingRule.create', entityId: rule.ruleId }),
    );

    const minimal = await service.createPricingRule(user, {
      zoneId: zone.zoneId,
      vehicleClass: '3W',
      baseFare: 50,
      perKm: 15,
    } as any);
    expect(minimal).toEqual(
      expect.objectContaining({
        minKm: 1,
        loadingFee: 0,
        helperFee: 0,
        waitingFeePerMin: 0,
        taxPct: 0,
        commissionPct: 0,
        weightSlabs: [],
        volumeSlabs: [],
        cancellationPolicy: [],
        active: true,
      }),
    );
  });

  it('rejects missing zones, wrapping/past-active windows, overlapping active rules and invalid values', async () => {
    const { service } = freshService();
    const zone = await service.createZone(user, zoneInput() as any);
    await expect(service.createPricingRule(user, ruleInput('missing_zone') as any)).rejects.toBeInstanceOf(NotFoundException);

    const first = await service.createPricingRule(
      user,
      ruleInput(zone.zoneId, { activeFrom: '2026-01-01T00:00:00.000Z', activeTo: '2026-06-01T00:00:00.000Z' }) as any,
    );
    await expect(
      service.createPricingRule(user, ruleInput(zone.zoneId, { activeFrom: '2026-05-01T00:00:00.000Z', activeTo: '2026-12-01T00:00:00.000Z' }) as any),
    ).rejects.toThrow(/overlaps existing active rule/);
    // Adjacent window (starts exactly when first ends) is allowed.
    const second = await service.createPricingRule(
      user,
      ruleInput(zone.zoneId, { activeFrom: '2026-06-01T00:00:00.000Z', activeTo: '2026-12-01T00:00:00.000Z' }) as any,
    );
    expect(second.ruleId).not.toBe(first.ruleId);
    // Inactive overlapping rule is allowed (draft/history).
    const inactive = await service.createPricingRule(
      user,
      ruleInput(zone.zoneId, { active: false, activeFrom: '2026-02-01T00:00:00.000Z', activeTo: '2026-03-01T00:00:00.000Z' }) as any,
    );
    expect(inactive.active).toBe(false);

    await expect(service.createPricingRule(user, ruleInput(zone.zoneId, { vehicleClass: 'MINI_TRUCK', activeFrom: '2027-02-01T00:00:00.000Z', activeTo: '2027-01-01T00:00:00.000Z' }) as any)).rejects.toThrow(/after activeFrom/);
    await expect(service.createPricingRule(user, ruleInput(zone.zoneId, { vehicleClass: 'TEMPO', baseFare: -1 }) as any)).rejects.toThrow(/baseFare/);
    await expect(service.createPricingRule(user, ruleInput(zone.zoneId, { vehicleClass: 'TRUCK', weightSlabs: [{ upToKg: 2, fee: 1 }, { upToKg: 2, fee: 2 }] }) as any)).rejects.toThrow(/duplicate/);
    await expect(service.createPricingRule(user, ruleInput(zone.zoneId, { vehicleClass: 'TRUCK', cancellationPolicy: [{ stage: 'whenever', feeType: 'flat', feeValue: 5 }] }) as any)).rejects.toThrow(/stage/);
    await expect(service.createPricingRule(user, ruleInput(zone.zoneId, { vehicleClass: 'TRUCK', cancellationPolicy: [{ stage: 'before_assign', feeType: 'bogus' }] }) as any)).rejects.toThrow(/feeType/);
  });

  it('updates an existing rule (self-overlap allowed), audits changes, and lists with filters', async () => {
    const { service, audit } = freshService();
    const zone = await service.createZone(user, zoneInput() as any);
    const rule = await service.createPricingRule(user, ruleInput(zone.zoneId) as any);
    const updated = await service.updatePricingRule(user, rule.ruleId, {
      ...ruleInput(zone.zoneId),
      baseFare: 35,
      perKm: 14,
      active: false,
      activeFrom: '2026-01-01T00:00:00.000Z',
      activeTo: '2026-02-01T00:00:00.000Z',
    } as any);
    expect(updated).toEqual(expect.objectContaining({ ruleId: rule.ruleId, baseFare: 35, perKm: 14, active: false }));
    expect(updated.activeFrom).toBe('2026-01-01T00:00:00.000Z');
    expect(audit.write).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'delivery.pricingRule.update',
        before: expect.objectContaining({ baseFare: 30 }),
        after: expect.objectContaining({ baseFare: 35 }),
      }),
    );
    await expect(service.updatePricingRule(user, 'unknown_rule', ruleInput(zone.zoneId) as any)).rejects.toBeInstanceOf(NotFoundException);

    const list = await service.listPricingRules(user, { zoneId: zone.zoneId });
    expect(list).toHaveLength(1);
    expect(await service.listPricingRules(user, { status: 'active' })).toEqual([]);
    expect(await service.listPricingRules({ ...user, companyId: 'comp_b' }, {})).toEqual([]);
  });

  it('rejects overlapping active rule on update but allows re-saving the same window', async () => {
    const { service } = freshService();
    const zone = await service.createZone(user, zoneInput() as any);
    const first = await service.createPricingRule(user, ruleInput(zone.zoneId, { activeFrom: '2026-01-01T00:00:00.000Z', activeTo: '2026-06-01T00:00:00.000Z' }) as any);
    const second = await service.createPricingRule(user, ruleInput(zone.zoneId, { activeFrom: '2026-06-01T00:00:00.000Z', activeTo: '2026-12-01T00:00:00.000Z' }) as any);
    // Self update preserving same window is allowed.
    const same = await service.updatePricingRule(user, first.ruleId, {
      ...ruleInput(zone.zoneId),
      baseFare: 40,
      activeFrom: '2026-01-01T00:00:00.000Z',
      activeTo: '2026-06-01T00:00:00.000Z',
    } as any);
    expect(same.baseFare).toBe(40);
    // Moving first into second's window conflicts.
    await expect(
      service.updatePricingRule(user, first.ruleId, {
        ...ruleInput(zone.zoneId),
        activeFrom: '2026-05-15T00:00:00.000Z',
        activeTo: '2026-07-01T00:00:00.000Z',
      } as any),
    ).rejects.toThrow(new RegExp(`overlaps existing active rule ${second.ruleId}`));
  });
});

describe('delivery admin slots CRUD (Chunk 2.1)', () => {
  it('creates a slot with zone defaults, derived cutoff, booked=0 and audit', async () => {
    const { service, slots, audit } = freshService();
    const zone = await service.createZone(user, zoneInput({ cutoffTime: '21:00' }) as any);
    const slot = await service.createSlot(user, slotInput(zone.zoneId) as any);
    expect(slot).toEqual(
      expect.objectContaining({
        slotId: expect.stringMatching(/^slot_/),
        companyId: 'comp_a',
        zoneId: zone.zoneId,
        date: '2026-12-20',
        startTime: '10:00',
        endTime: '12:00',
        capacity: 20,
        booked: 0,
        cutoffAt: '2026-12-20T15:30:00.000Z',
        vehicleClasses: ['2W'],
        vehicleClassRules: ['2W'],
      }),
    );
    const defaulted = await service.createSlot(user, {
      zoneId: zone.zoneId,
      date: '2026-12-21',
      startTime: '14:00',
      endTime: '16:00',
      capacity: 10,
    } as any);
    expect(defaulted.vehicleClasses).toEqual(['2W', '3W']);
    expect(slots.docs).toHaveLength(2);
    expect(audit.write).toHaveBeenCalledWith(expect.objectContaining({ action: 'delivery.slot.create', entityId: slot.slotId }));
  });

  it('rejects overlapping slots, invalid date/time/capacity, unknown zones and cross-tenant access', async () => {
    const { service } = freshService();
    const zone = await service.createZone(user, zoneInput() as any);
    await service.createSlot(user, slotInput(zone.zoneId) as any);
    await expect(service.createSlot(user, slotInput(zone.zoneId, { startTime: '11:00', endTime: '13:00' }) as any)).rejects.toThrow(/overlaps existing slot/);
    // Adjacent windows and different dates/zones are allowed.
    const adjacent = await service.createSlot(user, slotInput(zone.zoneId, { startTime: '12:00', endTime: '14:00' }) as any);
    expect(adjacent.startTime).toBe('12:00');
    await service.createSlot(user, slotInput(zone.zoneId, { date: '2026-12-21', startTime: '10:00', endTime: '12:00' }) as any);

    await expect(service.createSlot(user, slotInput('missing_zone') as any)).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.createSlot(user, slotInput(zone.zoneId, { date: '2026-02-30' }) as any)).rejects.toThrow(/valid calendar date/);
    await expect(service.createSlot(user, slotInput(zone.zoneId, { date: '2026-12-22', startTime: '12:00', endTime: '12:00' }) as any)).rejects.toThrow(/after/);
    await expect(service.createSlot(user, slotInput(zone.zoneId, { date: '2026-12-22', capacity: 0 }) as any)).rejects.toThrow(/capacity/);
    await expect(service.createSlot(user, slotInput(zone.zoneId, { date: '2026-12-22', vehicleClasses: [] }) as any)).rejects.toThrow(/at least one/);
    // Another tenant cannot use this zone or see its slots.
    await expect(service.createSlot({ ...user, companyId: 'comp_b' }, slotInput(zone.zoneId) as any)).rejects.toBeInstanceOf(NotFoundException);
    expect(await service.listSlots({ ...user, companyId: 'comp_b' }, {})).toEqual([]);
  });

  it('updates slot capacity/window without losing booked, enforces capacity >= booked, and lists/filter', async () => {
    const { service, slots, audit } = freshService();
    const zone = await service.createZone(user, zoneInput() as any);
    const created = await service.createSlot(user, slotInput(zone.zoneId) as any);
    const doc = slots.docs.find((row: any) => row.slotId === created.slotId);
    doc.booked = 12;
    const updated = await service.updateSlot(user, created.slotId, slotInput(zone.zoneId, { capacity: 18, endTime: '13:00' }) as any);
    expect(updated).toEqual(expect.objectContaining({ slotId: created.slotId, capacity: 18, booked: 12, endTime: '13:00' }));
    expect(audit.write).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'delivery.slot.update',
        before: expect.objectContaining({ capacity: 20, booked: 12 }),
        after: expect.objectContaining({ capacity: 18 }),
      }),
    );
    await expect(service.updateSlot(user, created.slotId, slotInput(zone.zoneId, { capacity: 10 }) as any)).rejects.toThrow(/cannot be lower than booked/);
    await expect(service.updateSlot({ ...user, companyId: 'comp_b' }, created.slotId, slotInput(zone.zoneId) as any)).rejects.toBeInstanceOf(NotFoundException);

    await service.createSlot(user, slotInput(zone.zoneId, { date: '2026-12-21', startTime: '09:00', endTime: '11:00' }) as any);
    const one = await service.listSlots(user, { zoneId: zone.zoneId, from: '2026-12-21', to: '2026-12-21' });
    expect(one).toHaveLength(1);
    expect(one[0]).toEqual(expect.objectContaining({ date: '2026-12-21', startTime: '09:00' }));
    const paged = await service.listSlots(user, { zoneId: zone.zoneId, limit: 1, page: 2 });
    expect(paged).toHaveLength(1);
    expect(paged[0].date).toBe('2026-12-21');
  });

  it('rejects slot updates that overlap another slot while allowing self-update', async () => {
    const { service } = freshService();
    const zone = await service.createZone(user, zoneInput() as any);
    const first = await service.createSlot(user, slotInput(zone.zoneId) as any);
    await service.createSlot(user, slotInput(zone.zoneId, { startTime: '12:00', endTime: '14:00' }) as any);
    const self = await service.updateSlot(user, first.slotId, slotInput(zone.zoneId, { capacity: 25 }) as any);
    expect(self.capacity).toBe(25);
    await expect(service.updateSlot(user, first.slotId, slotInput(zone.zoneId, { endTime: '12:30' }) as any)).rejects.toThrow(/overlaps existing slot/);
  });
});

describe('delivery admin controller contract (Chunk 2.1)', () => {
  it('requires a valid Idempotency-Key on POST creates and delegates CRUD', async () => {
    const service: any = {
      listZones: jest.fn(async () => []),
      createZone: jest.fn(async () => ({ zoneId: 'zone_1' })),
      getZone: jest.fn(async () => ({ zoneId: 'zone_1' })),
      updateZone: jest.fn(async () => ({ zoneId: 'zone_1' })),
      listPricingRules: jest.fn(async () => []),
      createPricingRule: jest.fn(async () => ({ ruleId: 'rule_1' })),
      updatePricingRule: jest.fn(async () => ({ ruleId: 'rule_1' })),
      listSlots: jest.fn(async () => []),
      createSlot: jest.fn(async () => ({ slotId: 'slot_1' })),
      updateSlot: jest.fn(async () => ({ slotId: 'slot_1' })),
    };
    const controller = new DeliveryAdminController(service);
    const zoneDto: any = zoneInput();
    const ruleDto: any = ruleInput('zone_1');
    const slotDto: any = slotInput('zone_1');

    expect(() => controller.createZone(user, zoneDto, undefined)).toThrow(BadRequestException);
    expect(() => controller.createZone(user, zoneDto, 'short')).toThrow(BadRequestException);
    expect(() => controller.createZone(user, zoneDto, 'bad key with spaces')).toThrow(BadRequestException);
    await expect(controller.createZone(user, zoneDto, 'idem-key-0001')).resolves.toEqual({ zoneId: 'zone_1' });
    expect(service.createZone).toHaveBeenCalledWith(user, zoneDto);

    expect(() => controller.createPricingRule(user, ruleDto, undefined)).toThrow(BadRequestException);
    await expect(controller.createPricingRule(user, ruleDto, 'idem-key-0002')).resolves.toEqual({ ruleId: 'rule_1' });
    expect(() => controller.createSlot(user, slotDto, '')).toThrow(BadRequestException);
    await expect(controller.createSlot(user, slotDto, 'idem-key-0003')).resolves.toEqual({ slotId: 'slot_1' });

    await controller.listZones(user, {});
    await controller.getZone(user, 'zone_1');
    await controller.updateZone(user, 'zone_1', { name: 'New name' } as any);
    await controller.listPricingRules(user, {});
    await controller.updatePricingRule(user, 'rule_1', ruleDto);
    await controller.listSlots(user, {});
    await controller.updateSlot(user, 'slot_1', slotDto);
    expect(service.updateZone).toHaveBeenCalledWith(user, 'zone_1', { name: 'New name' });
  });

  it('implements every zone/pricing/slot route declared in the delivery manifest', () => {
    const manifestRoutes = DELIVERY_ROUTES.filter(
      (route) => route.path.includes('/admin/delivery/zones') || route.path.includes('/admin/delivery/pricing-rules') || route.path.includes('/admin/delivery/slots'),
    );
    const methodNames = Object.getOwnPropertyNames(DeliveryAdminController.prototype).filter((name) => name !== 'constructor');
    const implemented = new Set<string>();
    const methodMap: Record<number, string> = { 0: 'GET', 1: 'POST', 2: 'PUT', 3: 'DELETE', 4: 'PATCH' };
    const base = String(Reflect.getMetadata(PATH_METADATA, DeliveryAdminController) || '');
    for (const name of methodNames) {
      const fn = (DeliveryAdminController.prototype as any)[name];
      const path = Reflect.getMetadata(PATH_METADATA, fn);
      const method = Reflect.getMetadata(METHOD_METADATA, fn);
      if (path === undefined || method === undefined) continue;
      implemented.add(`${methodMap[method] || method} ${base}/${path}`);
    }
    for (const route of manifestRoutes) {
      const relative = route.path.replace('/api/v1/', '').replace(/\{([^}]+)\}/g, ':$1');
      expect(implemented.has(`${route.method} ${relative}`)).toBe(true);
    }
    expect(manifestRoutes.length).toBeGreaterThanOrEqual(10);
  });
});
