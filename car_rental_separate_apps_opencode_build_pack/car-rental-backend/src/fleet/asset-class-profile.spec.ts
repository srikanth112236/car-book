import { AssetClassRegistryService } from './asset-class-registry.service';

function query(value: any) {
  const q: any = { lean: async () => value };
  return q;
}

function service(enabled: string[]) {
  const model: any = {
    countDocuments: jest.fn(async () => 1),
    find: jest.fn(() => query([
      { code: 'car', label: 'Car' },
      { code: 'bike', label: 'Bike' },
      { code: 'bus', label: 'Bus' },
    ])),
  };
  const settings: any = {
    findOne: jest.fn(() => ({ select: () => query({ enabledAssetClasses: enabled }) })),
  };
  return new AssetClassRegistryService(model, settings);
}

describe('fleet profile asset-class filtering', () => {
  it('returns only the tenant enabled classes', async () => {
    const svc = service(['car', 'bike']);
    const rows = await svc.list('comp1');
    expect(rows.map((row) => row.code)).toEqual(['bike', 'car']);
  });

  it('returns every class when the profile is empty', async () => {
    const svc = service([]);
    const rows = await svc.list('comp1');
    expect(rows.map((row) => row.code)).toEqual(['bike', 'bus', 'car']);
  });

  it('blocks a vehicle class that is not enabled', async () => {
    const svc = service(['car', 'bike']);
    await expect(svc.assertEnabled('comp1', 'bus')).rejects.toThrow('not enabled');
  });
});
