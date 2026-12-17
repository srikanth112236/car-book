import { BadRequestException } from '@nestjs/common';
import { ServiceOfferingsService } from './service-offerings.service';
import { RENTAL_MODELS } from './taxonomy';

const user: any = { sub: 'u1', companyId: 'c1', email: 'owner@example.com', role: 'TENANT_ADMIN', permissions: ['*'] };

function buildService(opts: { rows?: any[]; settings?: any } = {}) {
  const rows: any[] = (opts.rows || []).map((row) => ({ ...row }));
  const upsert = (filter: any, update: any) => {
    const existing = rows.find((row) => row.companyId === filter.companyId && row.rentalModel === filter.rentalModel);
    if (existing) {
      Object.assign(existing, update.$set, { updatedAt: new Date() });
    } else {
      rows.push({
        companyId: filter.companyId,
        rentalModel: filter.rentalModel,
        ...update.$set,
        ...(update.$setOnInsert || {}),
        updatedAt: new Date(),
      });
    }
  };
  const offerings: any = {
    find: jest.fn(() => ({ lean: async () => rows.map((row) => ({ ...row })) })),
    bulkWrite: jest.fn(async (ops: any[]) => {
      for (const op of ops) upsert(op.updateOne.filter, op.updateOne.update);
      return { ok: 1 };
    }),
    updateOne: jest.fn(async (filter: any, update: any) => {
      upsert(filter, update);
      return { acknowledged: true };
    }),
  };
  const settings: any = {
    findOne: jest.fn(() => {
      const promise: any = Promise.resolve(opts.settings || null);
      promise.lean = async () => opts.settings || null;
      return promise;
    }),
  };
  const auditLog: any = { write: jest.fn(async () => undefined) };
  const svc = new ServiceOfferingsService(offerings, settings, auditLog);
  return { svc, offerings, settings, auditLog, rows };
}

describe('ServiceOfferingsService', () => {
  it('derives all 10 built-ins as enabled when the tenant has no saved configuration', async () => {
    const { svc } = buildService();
    const result = await svc.list(user);
    expect(result.summary).toEqual({ total: 10, enabled: 10 });
    expect(result.offerings).toHaveLength(RENTAL_MODELS.length);
    const selfDrive = result.offerings.find((o) => o.rentalModel === 'selfDrive')!;
    expect(selfDrive).toEqual(expect.objectContaining({
      configured: false,
      enabled: true,
      label: 'Self-drive rentals',
      mode: 'self-drive',
      assetClasses: ['car', 'bike'],
      tripTypes: ['local-hourly', 'local-package', 'one-way', 'daily', 'weekly'],
      defaults: expect.objectContaining({ rateUnit: 'day', driverIncluded: false, deposit: 5000 }),
    }));
    const monthly = result.offerings.find((o) => o.rentalModel === 'monthlySubscription')!;
    expect(monthly.defaults.rateUnit).toBe('month');
    expect(monthly.mode).toBe('subscription');
  });

  it('derives enabled models and asset classes from legacy company settings', async () => {
    const { svc } = buildService({
      settings: { rentalModels: ['selfDrive', 'chauffeur'], enabledAssetClasses: ['car'] },
    });
    const result = await svc.list(user);
    expect(result.summary).toEqual({ total: 10, enabled: 2 });
    expect(result.offerings.filter((o) => o.enabled).map((o) => o.rentalModel)).toEqual(['selfDrive', 'chauffeur']);
    expect(result.offerings.find((o) => o.rentalModel === 'selfDrive')!.assetClasses).toEqual(['car']);
    // chauffeur recommends car + tempo; tenant only runs cars
    expect(result.offerings.find((o) => o.rentalModel === 'chauffeur')!.assetClasses).toEqual(['car']);
    // outstation (disabled) recommends car/tempo/bus, narrowed to the tenant's car
    expect(result.offerings.find((o) => o.rentalModel === 'outstation')!.assetClasses).toEqual(['car']);
  });

  it('falls back to a model recommendation when the tenant has no overlapping asset class', async () => {
    const { svc } = buildService({
      settings: { rentalModels: ['selfDrive', 'busStaff'], enabledAssetClasses: ['car'] },
    });
    const result = await svc.list(user);
    expect(result.offerings.find((o) => o.rentalModel === 'busStaff')!.assetClasses).toEqual(['bus', 'tempo']);
  });

  it('returns persisted rows, normalises legacy labels and drops unknown stored codes', async () => {
    const { svc } = buildService({
      settings: { rentalModels: ['selfDrive'], enabledAssetClasses: ['car'] },
      rows: [
        {
          companyId: 'c1',
          rentalModel: 'selfDrive',
          enabled: true,
          assetClasses: ['Cars & SUVs', 'car', 'spaceship'],
          tripTypes: ['Local Rental (Hourly)', 'hourly', 'bogus'],
          defaults: { rateUnit: 'week', deposit: 7000, driverIncluded: true, gstRate: 40, minUnits: -1 },
          updatedAt: '2026-12-16T10:00:00.000Z',
          updatedBy: 'u9',
        },
        {
          companyId: 'c1',
          rentalModel: 'chauffeur',
          enabled: false,
          assetClasses: [],
          tripTypes: [],
          defaults: {},
        },
      ],
    });
    const result = await svc.list(user);
    const selfDrive = result.offerings.find((o) => o.rentalModel === 'selfDrive')!;
    expect(selfDrive.configured).toBe(true);
    expect(selfDrive.assetClasses).toEqual(['car']);
    expect(selfDrive.tripTypes).toEqual(['local-hourly']);
    expect(selfDrive.defaults).toEqual(expect.objectContaining({ rateUnit: 'week', deposit: 7000, driverIncluded: true }));
    // invalid stored values fall back to the built-in defaults
    expect(selfDrive.defaults.gstRate).toBe(0);
    expect(selfDrive.defaults.minUnits).toBe(1);
    expect(selfDrive.updatedBy).toBe('u9');
    const chauffeur = result.offerings.find((o) => o.rentalModel === 'chauffeur')!;
    expect(chauffeur.enabled).toBe(false);
    expect(chauffeur.assetClasses).toEqual([]);
    // other models still derive from settings (only selfDrive explicitly enabled there)
    expect(result.summary).toEqual({ total: 10, enabled: 1 });
  });

  it('saveAll persists all built-ins, merges partial payloads and audits the change', async () => {
    const { svc, rows, auditLog } = buildService({ settings: { rentalModels: ['selfDrive'], enabledAssetClasses: ['car'] } });
    const result = await svc.saveAll(user, {
      offerings: [
        {
          rentalModel: 'selfDrive',
          enabled: true,
          assetClasses: ['car', 'bike'],
          tripTypes: ['local-hourly', 'daily'],
          defaults: { rateUnit: 'day', deposit: 4500, driverPerDay: 0, driverIncluded: false, includedKm: 250, gstRate: 18 },
        },
        { rentalModel: 'chauffeur', enabled: true, assetClasses: ['car'], tripTypes: ['local-hourly'], defaults: { driverIncluded: true, driverPerDay: 800 } },
        { rentalModel: 'outstation', enabled: false },
      ],
    });
    expect(rows).toHaveLength(10);
    const selfDrive = result.offerings.find((o) => o.rentalModel === 'selfDrive')!;
    expect(selfDrive.configured).toBe(true);
    expect(selfDrive.tripTypes).toEqual(['local-hourly', 'daily']);
    expect(selfDrive.defaults).toEqual(expect.objectContaining({ deposit: 4500, gstRate: 18 }));
    // unspecified defaults keep built-in values
    expect(selfDrive.defaults.nightCharge).toBe(0);
    const chauffeur = result.offerings.find((o) => o.rentalModel === 'chauffeur')!;
    expect(chauffeur.enabled).toBe(true);
    expect(chauffeur.defaults.driverPerDay).toBe(800);
    expect(chauffeur.defaults.deposit).toBe(3000);
    expect(result.offerings.find((o) => o.rentalModel === 'outstation')!.enabled).toBe(false);
    // untouched models keep their derived state and get materialised
    const wedding = result.offerings.find((o) => o.rentalModel === 'wedding')!;
    expect(wedding.configured).toBe(true);
    expect(wedding.enabled).toBe(false);
    expect(result.summary.enabled).toBe(2);
    expect(auditLog.write).toHaveBeenCalledWith(expect.objectContaining({
      action: 'service_offerings.updated',
      entity: 'ServiceOffering',
      entityId: 'c1',
      before: { enabled: ['selfDrive'] },
      after: expect.objectContaining({ enabled: ['selfDrive', 'chauffeur'] }),
    }));
  });

  it('rejects malformed bulk payloads without writing', async () => {
    const { svc, offerings, auditLog } = buildService();
    await expect(svc.saveAll(user, { offerings: 'nope' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.saveAll(user, { offerings: [{ rentalModel: 'spaceship', enabled: true }] })).rejects.toThrow(/Unknown rental model/);
    await expect(svc.saveAll(user, {
      offerings: [{ rentalModel: 'selfDrive' }, { rentalModel: 'selfDrive' }],
    })).rejects.toThrow(/Duplicate offering/);
    expect(offerings.bulkWrite).not.toHaveBeenCalled();
    expect(auditLog.write).not.toHaveBeenCalled();
  });

  it('validates asset classes, trip types, defaults and enabled requirements', async () => {
    const { svc, offerings } = buildService();
    await expect(svc.saveAll(user, {
      offerings: [{ rentalModel: 'selfDrive', enabled: true, assetClasses: ['spaceship'], tripTypes: ['daily'] }],
    })).rejects.toThrow(/Unknown vehicle type 'spaceship'/);
    await expect(svc.saveAll(user, {
      offerings: [{ rentalModel: 'selfDrive', enabled: true, assetClasses: ['car'], tripTypes: ['moon-tour'] }],
    })).rejects.toThrow(/Unknown trip type 'moon-tour'/);
    await expect(svc.saveAll(user, {
      offerings: [{ rentalModel: 'selfDrive', enabled: true, assetClasses: [], tripTypes: ['daily'] }],
    })).rejects.toThrow(/at least one vehicle type/);
    await expect(svc.saveAll(user, {
      offerings: [{ rentalModel: 'selfDrive', enabled: true, assetClasses: ['car'], tripTypes: [] }],
    })).rejects.toThrow(/at least one trip type/);
    await expect(svc.saveAll(user, {
      offerings: [{ rentalModel: 'selfDrive', defaults: { rateUnit: 'fortnight' } }],
    })).rejects.toThrow(/rateUnit/);
    await expect(svc.saveAll(user, {
      offerings: [{ rentalModel: 'selfDrive', defaults: { gstRate: 40 } }],
    })).rejects.toThrow(/gstRate/);
    await expect(svc.saveAll(user, {
      offerings: [{ rentalModel: 'selfDrive', defaults: { deposit: -5 } }],
    })).rejects.toThrow(/deposit/);
    await expect(svc.saveAll(user, {
      offerings: [{ rentalModel: 'selfDrive', defaults: { driverIncluded: 'yes' } }],
    })).rejects.toThrow(/driverIncluded/);
    await expect(svc.saveAll(user, {
      offerings: [{ rentalModel: 'selfDrive', enabled: 'yes' }],
    })).rejects.toThrow(/enabled/);
    expect(offerings.bulkWrite).not.toHaveBeenCalled();
  });

  it('refuses to save when no service is enabled', async () => {
    const { svc, offerings } = buildService({ settings: { rentalModels: ['selfDrive'] } });
    const disableAll = RENTAL_MODELS.map((model) => ({ rentalModel: model.code, enabled: false }));
    await expect(svc.saveAll(user, { offerings: disableAll })).rejects.toThrow(/Enable at least one service/);
    expect(offerings.bulkWrite).not.toHaveBeenCalled();
  });

  it('allows disabling a model with empty lists, but validates them when re-enabled', async () => {
    const { svc, rows } = buildService({ settings: { rentalModels: ['selfDrive', 'chauffeur'] } });
    const off = await svc.updateOne(user, 'chauffeur', { enabled: false, assetClasses: [], tripTypes: [] });
    expect(off.offerings.find((o) => o.rentalModel === 'chauffeur')!.enabled).toBe(false);
    expect(rows.find((row) => row.rentalModel === 'chauffeur')).toEqual(expect.objectContaining({
      enabled: false,
      assetClasses: [],
      tripTypes: [],
    }));
    await expect(svc.updateOne(user, 'chauffeur', { enabled: true })).rejects.toThrow(/at least one vehicle type/);
    const on = await svc.updateOne(user, 'chauffeur', {
      enabled: true,
      assetClasses: ['car'],
      tripTypes: ['local-hourly', 'airport-transfer'],
    });
    expect(on.offerings.find((o) => o.rentalModel === 'chauffeur')).toEqual(expect.objectContaining({
      enabled: true,
      assetClasses: ['car'],
      tripTypes: ['local-hourly', 'airport-transfer'],
    }));
  });

  it('updateOne rejects unknown models and disabling the last enabled service', async () => {
    const { svc, offerings } = buildService({ settings: { rentalModels: ['selfDrive'] } });
    await expect(svc.updateOne(user, 'spaceship', { enabled: true })).rejects.toThrow(/Unknown rental model/);
    await expect(svc.updateOne(user, 'selfDrive', { enabled: false })).rejects.toThrow(/Enable at least one service/);
    expect(offerings.updateOne).not.toHaveBeenCalled();
    await expect(svc.updateOne(user, 'chauffeur', null)).resolves.toBeDefined();
  });
});
