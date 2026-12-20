import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import { RideRateCardsService } from './ride-ratecards.service';

function user(overrides: Partial<AuthUser> = {}): AuthUser {
  return {
    sub: 'user_a',
    email: 'admin@example.com',
    companyId: 'comp_a',
    branchIds: [],
    allBranches: true,
    roleIds: [],
    permissions: ['rides.ratecards.manage'],
    ...overrides,
  } as AuthUser;
}

function matches(doc: Record<string, any>, filter: Record<string, any>): boolean {
  return Object.entries(filter).every(([key, expected]) => {
    if (key === '$or') return (expected as any[]).some((cond) => matches(doc, cond));
    if (key === '_id') return String(doc._id) === String(expected?.toString?.() ?? expected);
    if (expected && typeof expected === 'object' && !Array.isArray(expected) && !(expected instanceof Date)) {
      if (Array.isArray((expected as any).$in)) return (expected as any).$in.includes(doc[key]);
      if ((expected as any).$regex) return new RegExp((expected as any).$regex, (expected as any).$options).test(String(doc[key]));
    }
    return doc[key] === expected;
  });
}

function withSave(row: Record<string, any>) {
  const doc: any = { ...row };
  doc.save = jest.fn(async () => {
    Object.assign(row, { ...doc });
    delete doc.save;
    return doc;
  });
  return doc;
}

function buildHarness(rows: any[] = []) {
  const store = rows.map((row) => ({ ...row }));
  function chain(filter: Record<string, any>) {
    let sortSpec: Record<string, 1 | -1> = {};
    const selected = () => {
      const rows = store.filter((row) => matches(row, filter));
      const entries = Object.entries(sortSpec);
      if (!entries.length) return rows;
      return [...rows].sort((a, b) => {
        for (const [key, dir] of entries) {
          if (a[key] === b[key]) continue;
          return (a[key] > b[key] ? 1 : -1) * dir;
        }
        return 0;
      });
    };
    const q: any = {
      sort: (spec: Record<string, 1 | -1>) => {
        sortSpec = spec || {};
        return q;
      },
      limit: () => q,
      select: () => q,
      lean: async () => selected().map((row) => ({ ...row })),
      then: (resolve: any, reject: any) => Promise.resolve(selected().map((row) => withSave(row))).then(resolve, reject),
    };
    return q;
  }
  const model: any = {
    find: jest.fn((filter: any) => chain(filter)),
    create: jest.fn(async (payload: any) => {
      const row: any = { _id: `rc_oid_${store.length + 1}`, ...payload };
      store.push(row);
      return { ...row, toObject: () => ({ ...row }) };
    }),
  };
  const audit = { write: jest.fn(async () => undefined) };
  const service = new RideRateCardsService(model, audit as any);
  return { service, model, audit, store };
}

function v1(overrides: Record<string, any> = {}) {
  return {
    _id: 'rc_oid_1',
    rateCardId: 'rc_zone_a',
    version: 1,
    companyId: 'comp_a',
    currency: 'INR',
    zoneId: 'zone_a',
    vehicleClass: 'BIKE',
    baseFarePaise: 2000,
    includedKm: 2,
    perKmPaise: 900,
    perMinPaise: 100,
    minFarePaise: 2500,
    nightWindow: { start: '22:00', end: '05:00' },
    nightMultiplierBps: 12500,
    waitingFreeMinutes: 5,
    waitingPerMinPaise: 100,
    freePickupKm: 2,
    pickupPerKmPaise: 300,
    platformFeePaise: 300,
    taxPct: 0,
    active: true,
    effectiveFrom: new Date('2026-12-01T00:00:00.000Z'),
    ...overrides,
  };
}

describe('RideRateCardsService (Phase 1.2)', () => {
  it('creates a version-1 zone rate card with defaults and audits', async () => {
    const { service, model, audit } = buildHarness();
    const out = await service.createRateCard(user(), {
      zoneId: 'zone_a',
      vehicleClass: 'BIKE',
      baseFarePaise: 2000,
      perKmPaise: 900,
      minFarePaise: 2500,
    });
    expect(model.create).toHaveBeenCalledTimes(1);
    expect(out).toMatchObject({
      rateCardId: expect.stringMatching(/^rc_/),
      version: 1,
      zoneId: 'zone_a',
      vehicleClass: 'BIKE',
      currency: 'INR',
      baseFarePaise: 2000,
      includedKm: 0,
      perKmPaise: 900,
      perMinPaise: 0,
      minFarePaise: 2500,
      nightWindow: { start: '22:00', end: '05:00' },
      nightMultiplierBps: 10000,
      waitingFreeMinutes: 5,
      waitingPerMinPaise: 0,
      freePickupKm: 2,
      pickupPerKmPaise: 0,
      platformFeePaise: 300,
      taxPct: 0,
      active: true,
    });
    expect(audit.write).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'rides.ratecard.create', entity: 'rides.rateCard', entityId: `${out.rateCardId}:v1` }),
    );
  });

  it('creates tier presets and rejects invalid create payloads', async () => {
    const { service, model } = buildHarness();
    const out = await service.createRateCard(user(), {
      cityTier: 'tier_2',
      vehicleClass: 'AUTO',
      baseFarePaise: 2800,
      perKmPaise: 1200,
      minFarePaise: 3200,
      nightMultiplierBps: 12500,
      platformFeePaise: 300,
    });
    expect(out).toMatchObject({ cityTier: 'tier_2', vehicleClass: 'AUTO', version: 1 });
    expect(out).not.toHaveProperty('zoneId');

    await expect(
      service.createRateCard(user(), { zoneId: 'zone_a', cityTier: 'tier_1', vehicleClass: 'BIKE', baseFarePaise: 1, perKmPaise: 1, minFarePaise: 1 }),
    ).rejects.toThrow(BadRequestException);
    await expect(service.createRateCard(user(), { zoneId: 'zone_a', vehicleClass: 'BIKE', baseFarePaise: 2000 })).rejects.toThrow(
      /perKmPaise/,
    );
    await expect(
      service.createRateCard(user(), { zoneId: 'zone_a', vehicleClass: 'TRUCK', baseFarePaise: 1, perKmPaise: 1, minFarePaise: 1 }),
    ).rejects.toThrow(BadRequestException);
    expect(model.create).toHaveBeenCalledTimes(1);
  });

  it('creates next version from rateCardId with inherited values, rejecting scope/class changes', async () => {
    const { service, audit } = buildHarness([v1({ active: false })]);
    const v2 = await service.createRateCard(user(), {
      rateCardId: 'rc_zone_a',
      baseFarePaise: 2200,
      effectiveFrom: '2026-12-20T00:00:00.000Z',
    });
    expect(v2).toMatchObject({
      rateCardId: 'rc_zone_a',
      version: 2,
      zoneId: 'zone_a',
      vehicleClass: 'BIKE',
      baseFarePaise: 2200,
      perKmPaise: 900,
      perMinPaise: 100,
      minFarePaise: 2500,
      nightMultiplierBps: 12500,
      active: true,
      effectiveFrom: '2026-12-20T00:00:00.000Z',
    });
    expect(v2).not.toHaveProperty('effectiveTo');
    expect(audit.write).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'rides.ratecard.create', entityId: 'rc_zone_a:v2' }));

    await expect(
      service.createRateCard(user(), { rateCardId: 'rc_zone_a', cityTier: 'tier_1', baseFarePaise: 2200 }),
    ).rejects.toThrow(/cannot change/);
    await expect(
      service.createRateCard(user(), { rateCardId: 'rc_zone_a', vehicleClass: 'AUTO', baseFarePaise: 2200 }),
    ).rejects.toThrow(/cannot change/);
    await expect(service.createRateCard(user(), { rateCardId: 'missing', baseFarePaise: 2200 })).rejects.toThrow(
      NotFoundException,
    );
    await expect(
      service.createRateCard(user({ companyId: 'comp_b' }), { rateCardId: 'rc_zone_a', baseFarePaise: 2200 }),
    ).rejects.toThrow(NotFoundException);
  });

  it('prevents overlapping active windows for the same scope/class and allows non-overlapping or inactive versions', async () => {
    const activeV1 = v1({ active: true, effectiveTo: new Date('2026-12-20T00:00:00.000Z') });
    await expect(
      buildHarness([activeV1]).service.createRateCard(user(), {
        rateCardId: 'rc_zone_a',
        baseFarePaise: 2200,
        effectiveFrom: '2026-12-19T00:00:00.000Z',
      }),
    ).rejects.toThrow(/overlaps rc_zone_a v1/);

    const nonOverlapping = await buildHarness([activeV1]).service.createRateCard(user(), {
      rateCardId: 'rc_zone_a',
      baseFarePaise: 2200,
      effectiveFrom: '2026-12-20T00:00:00.000Z',
    });
    expect(nonOverlapping.version).toBe(2);

    const inactive = await buildHarness([activeV1]).service.createRateCard(user(), {
      rateCardId: 'rc_zone_a',
      baseFarePaise: 2200,
      active: false,
    });
    expect(inactive.active).toBe(false);
  });

  it('lists and gets rate cards with tenant scoping, latest/specific version lookup and query filters', async () => {
    const { service } = buildHarness([
      v1(),
      v1({ _id: 'rc_oid_2', version: 2, baseFarePaise: 2200, active: false }),
      v1({ _id: 'rc_oid_3', rateCardId: 'rc_other', companyId: 'comp_b' }),
      v1({ _id: 'rc_oid_4', rateCardId: 'rc_tier', zoneId: undefined, cityTier: 'tier_2', vehicleClass: 'AUTO' }),
    ]);
    await expect(service.listRateCards(user({ companyId: '' }))).rejects.toThrow(ForbiddenException);

    const list = await service.listRateCards(user(), { vehicleClass: 'bike', active: 'active', zoneId: 'zone_a' });
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ rateCardId: 'rc_zone_a', version: 1 });
    expect(list[0]).not.toHaveProperty('companyId');
    await expect(service.listRateCards(user(), { vehicleClass: 'TRUCK' })).rejects.toThrow(BadRequestException);
    await expect(service.listRateCards(user(), { cityTier: 'tier_9' })).rejects.toThrow(BadRequestException);

    const latest = await service.getRateCard(user(), 'rc_zone_a');
    expect(latest.version).toBe(2);
    const specific = await service.getRateCard(user(), 'rc_zone_a', '1');
    expect(specific.version).toBe(1);
    await expect(service.getRateCard(user(), 'rc_zone_a', '0')).rejects.toThrow(BadRequestException);
    await expect(service.getRateCard(user({ companyId: 'comp_b' }), 'rc_zone_a')).rejects.toThrow(NotFoundException);
    await expect(service.getRateCard(user(), 'missing')).rejects.toThrow(NotFoundException);
  });

  it('updates only lifecycle fields (window/active) and rejects price mutations on an existing version', async () => {
    const { service, audit } = buildHarness([v1()]);
    const updated = await service.updateRateCard(user(), 'rc_zone_a', {
      effectiveTo: '2027-01-01T00:00:00.000Z',
    });
    expect(updated.effectiveTo).toBe('2027-01-01T00:00:00.000Z');
    expect(updated.baseFarePaise).toBe(2000);
    expect(audit.write).toHaveBeenCalledWith(expect.objectContaining({ action: 'rides.ratecard.update', entityId: 'rc_zone_a:v1' }));

    await expect(service.updateRateCard(user(), 'rc_zone_a', { baseFarePaise: 9999 })).rejects.toThrow(/cannot be changed/);
    await expect(service.updateRateCard(user(), 'rc_zone_a', { vehicleClass: 'AUTO' })).rejects.toThrow(/cannot be changed/);
    await expect(service.updateRateCard(user(), 'rc_zone_a', { rateCardId: 'rc_new' })).rejects.toThrow(/cannot be changed/);
    await expect(service.updateRateCard(user(), 'rc_zone_a', { effectiveFrom: '2027-02-01T00:00:00.000Z' })).rejects.toThrow(
      /effectiveTo must be after effectiveFrom/,
    );

    const deactivated = await service.updateRateCard(user(), 'rc_zone_a', { active: false });
    expect(deactivated.active).toBe(false);
    await expect(service.updateRateCard(user(), 'missing', { active: false })).rejects.toThrow(NotFoundException);

    const overlapHarness = buildHarness([
      v1({ _id: 'rc_oid_1', rateCardId: 'rc_a' }),
      v1({ _id: 'rc_oid_2', rateCardId: 'rc_b', effectiveFrom: new Date('2026-12-10T00:00:00.000Z') }),
    ]);
    await expect(overlapHarness.service.updateRateCard(user(), 'rc_a', { active: true })).rejects.toThrow(/overlaps rc_b v1/);
  });
});
