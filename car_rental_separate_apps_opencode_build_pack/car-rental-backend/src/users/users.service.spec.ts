import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { UsersService } from './users.service';

function buildService() {
  const quotas = { assertCanAdd: jest.fn().mockResolvedValue(undefined) } as any;
  const events = { publish: jest.fn() } as any;
  const model = {
    updateOne: jest.fn().mockResolvedValue({ modifiedCount: 1 }),
    findOne: jest.fn(),
  } as any;
  const roles = { find: jest.fn().mockReturnValue({ lean: jest.fn().mockResolvedValue([]) }) } as any;
  return new UsersService(model, roles, quotas, events);
}

describe('UsersService hardening', () => {
  it('rejects staff creation without a role', async () => {
    const svc = buildService();
    await expect(
      svc.create(
        { sub: 'actor', companyId: 'comp_acme', permissions: ['*'], roleIds: [], branchIds: [], allBranches: true, email: 'a@x.com' } as any,
        { name: 'New Staff', email: 'staff@acme.com', phone: '9999999999', password: 'Password@123' } as any,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('prevents a non-owner from assigning a wildcard role', () => {
    const svc = buildService();
    expect(() =>
      (svc as any).assertCanAssignRoles(
        { permissions: ['users.manage'] } as any,
        [{ name: 'Admin', permissions: ['*'] }],
      ),
    ).toThrow(ForbiddenException);
  });

  it('allows an owner to assign a wildcard role', () => {
    const svc = buildService();
    expect(() =>
      (svc as any).assertCanAssignRoles(
        { permissions: ['*'] } as any,
        [{ name: 'Admin', permissions: ['*'] }],
      ),
    ).not.toThrow();
  });

  it('updateSelf writes only whitelisted profile fields', async () => {
    const model = {
      findById: jest.fn(() => ({
        select: () => ({ lean: async () => ({ notificationPreferences: { emailNotify: false } }) }),
      })),
      findByIdAndUpdate: jest.fn(() => ({
        select: () => ({
          lean: async () => ({ _id: 'u1', name: 'New Name', phone: '9999999999' }),
        }),
      })),
    } as any;
    const svc = new UsersService(model, { find: jest.fn() } as any, { assertCanAdd: jest.fn() } as any, { publish: jest.fn() } as any);

    await svc.updateSelf(
      { sub: 'u1', companyId: 'comp1', permissions: [], branchIds: [], allBranches: true, email: 'u@x.com' } as any,
      {
        name: '  New Name  ',
        phone: ' 9999999999 ',
        notificationPreferences: { inAppNotify: true, emailNotify: 'yes' },
        roleIds: ['role1'],
        branchIds: ['br1'],
        allBranches: false,
        status: 'suspended',
        companyId: 'other',
      } as any,
    );

    const set = model.findByIdAndUpdate.mock.calls[0][1].$set;
    expect(set).toEqual({
      name: 'New Name',
      phone: '9999999999',
      notificationPreferences: { emailNotify: false, inAppNotify: true },
    });
    expect(set.roleIds).toBeUndefined();
    expect(set.branchIds).toBeUndefined();
    expect(set.status).toBeUndefined();
    expect(set.companyId).toBeUndefined();
  });

  it('updateSelf rejects an empty payload', async () => {
    const svc = buildService();
    await expect(
      svc.updateSelf(
        { sub: 'u1', companyId: 'comp1', permissions: [], branchIds: [], allBranches: true, email: 'u@x.com' } as any,
        {},
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
