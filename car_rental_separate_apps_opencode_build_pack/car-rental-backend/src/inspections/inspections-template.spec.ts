import { InspectionsService } from './inspections.service';

describe('Inspection template publishing', () => {
  it('publishes a new version and deactivates the previous one', async () => {
    const current = {
      _id: 't1',
      companyId: 'comp1',
      name: 'Car handover',
      assetClass: 'car',
      rentalType: 'rental',
      version: 'v2',
      items: [{ key: 'odometerKm', required: true }],
      active: true,
    };
    const svc: any = Object.create(InspectionsService.prototype);
    svc.templates = {
      findOne: jest.fn(async () => current),
      updateMany: jest.fn(async () => ({ modifiedCount: 1 })),
      create: jest.fn(async (row: any) => ({ _id: 't2', ...row })),
    };
    const user: any = { companyId: 'comp1', permissions: ['*'], roleIds: [], branchIds: [], allBranches: true };

    const next = await svc.publishTemplate(user, 't1');

    expect(svc.templates.updateMany).toHaveBeenCalledWith(
      { companyId: 'comp1', name: 'Car handover', active: true },
      { $set: { active: false } },
    );
    expect(next.version).toBe('v3');
    expect(next.active).toBe(true);
    expect(next.items).toEqual(current.items);
  });
});
