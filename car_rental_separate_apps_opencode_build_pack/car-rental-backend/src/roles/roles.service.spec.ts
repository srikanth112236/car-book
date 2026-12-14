import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { RolesService } from './roles.service';

function buildService() {
  const created = { toObject: () => ({ name: 'Dispatcher' }) };
  const model = {
    create: jest.fn().mockResolvedValue(created),
    findOne: jest.fn(),
    findOneAndUpdate: jest.fn(),
    updateOne: jest.fn(),
  } as any;
  const users = { countDocuments: jest.fn(), updateMany: jest.fn(), find: jest.fn() } as any;
  const audit = { write: jest.fn().mockResolvedValue(undefined) } as any;
  return new RolesService(model, users, audit);
}

const owner = {
  sub: 'owner',
  companyId: 'comp_acme',
  permissions: ['*'],
  roleIds: [],
  branchIds: [],
  allBranches: true,
  email: 'owner@acme.com',
} as any;

const clerk = {
  sub: 'clerk',
  companyId: 'comp_acme',
  permissions: ['roles.manage'],
  roleIds: [],
  branchIds: [],
  allBranches: true,
  email: 'clerk@acme.com',
} as any;

describe('RolesService hardening', () => {
  it('rejects tenant roles that shadow platform role names', async () => {
    const svc = buildService();
    await expect(
      svc.create('comp_acme', { name: 'SUPERADMIN', permissions: [] }, 'owner', owner),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      svc.create('comp_acme', { name: 'Billing Manager', permissions: [] }, 'owner', owner),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects unknown permissions', async () => {
    const svc = buildService();
    await expect(
      svc.create('comp_acme', { name: 'Dispatcher', permissions: ['not.a.permission'] }, 'owner', owner),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('stops a roles.manage clerk from granting wildcard', async () => {
    const svc = buildService();
    await expect(
      svc.create('comp_acme', { name: 'Super Clerk', permissions: ['*'] }, 'clerk', clerk),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('stops a clerk from granting permissions they do not hold', async () => {
    const svc = buildService();
    await expect(
      svc.create('comp_acme', { name: 'Finance', permissions: ['payments.manage'] }, 'clerk', clerk),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('allows an owner to create a role inside the catalogue', async () => {
    const svc = buildService();
    await expect(
      svc.create('comp_acme', { name: 'Dispatcher', permissions: ['bookings.view'] }, 'owner', owner),
    ).resolves.toBeDefined();
  });
});
