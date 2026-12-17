import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { UsersService } from './users.service';

function buildService() {
  const quotas = { assertCanAdd: jest.fn().mockResolvedValue(undefined) } as any;
  const events = { publish: jest.fn() } as any;
  const model = {
    updateOne: jest.fn().mockResolvedValue({ modifiedCount: 1 }),
    findOne: jest.fn(() => ({ select: () => ({ lean: async () => null }) })),
    create: jest.fn(),
  } as any;
  const roles = { find: jest.fn().mockReturnValue({ lean: jest.fn().mockResolvedValue([]) }) } as any;
  return new UsersService(model, roles, quotas, events);
}

const owner = {
  sub: 'actor', companyId: 'comp_acme', permissions: ['*'], roleIds: [], branchIds: [], allBranches: true, email: 'a@x.com',
} as any;

describe('UsersService duplicate email conflicts (Phase 6)', () => {
  it('returns a helpful 409 when a customer portal login already exists for the email', async () => {
    const model: any = {
      findOne: jest.fn(() => ({
        select: () => ({
          lean: async () => ({ _id: 'u-cust', role: 'CUSTOMER', roleIds: ['r-cust'], status: 'active' }),
        }),
      })),
      create: jest.fn(),
    };
    const svc = new UsersService(model, { find: jest.fn(() => ({ lean: async () => [] })) } as any, { assertCanAdd: jest.fn() } as any, { publish: jest.fn() } as any);
    let err: any;
    try {
      await svc.create(owner, { name: 'Asha', email: ' ASHA@Example.com ', phone: '9999999999', roleIds: ['r-staff'] } as any);
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(ConflictException);
    const response = err.getResponse() as any;
    expect(response.code).toBe('PORTAL_USER_EXISTS');
    expect(String(response.message)).toMatch(/customer portal login already exists/i);
    expect(String(response.message)).toMatch(/Portal access card/i);
    expect(response.conflicts).toEqual({ existingUserId: 'u-cust', existingRole: 'CUSTOMER', inactive: false });
    expect(model.findOne).toHaveBeenCalledWith({ companyId: 'comp_acme', email: 'asha@example.com' });
    expect(model.create).not.toHaveBeenCalled();
  });

  it('returns a helpful 409 for an existing staff user and flags inactive accounts', async () => {
    const model: any = {
      findOne: jest.fn(() => ({
        select: () => ({
          lean: async () => ({ _id: 'u-staff', role: 'TENANT_ADMIN', roleIds: ['r-admin'], status: 'inactive' }),
        }),
      })),
      create: jest.fn(),
    };
    const roles: any = {
      find: jest.fn(() => ({ lean: async () => [{ _id: 'r-admin', name: 'Admin', permissions: ['*'] }] })),
    };
    const svc = new UsersService(model, roles, { assertCanAdd: jest.fn() } as any, { publish: jest.fn() } as any);
    let err: any;
    try {
      await svc.create(owner, { name: 'Duplicate', email: 'staff@acme.com', phone: '9999999999', roleIds: ['r-admin'] } as any);
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(ConflictException);
    const response = err.getResponse() as any;
    expect(response.code).toBe('USER_EMAIL_EXISTS');
    expect(String(response.message)).toMatch(/already exists in this workspace \(TENANT_ADMIN, inactive\)/i);
    expect(String(response.message)).toMatch(/Reactivate the existing user/i);
    expect(model.create).not.toHaveBeenCalled();
  });
});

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
