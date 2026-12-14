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
});
