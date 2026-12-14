import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { AuthService } from './auth.service';

const workspaces = [
  { companyId: 'comp_a', name: 'Alpha Motors', status: 'active', roleIds: ['r1'], branchIds: [], allBranches: true, isOwner: true },
  { companyId: 'comp_b', name: 'Beta Rentals', status: 'active', roleIds: ['r2'], branchIds: ['br1'], allBranches: false, isOwner: false },
  { companyId: 'comp_s', name: 'Suspended Co', status: 'suspended', roleIds: [], branchIds: [], allBranches: false, isOwner: false },
];

function service(user: any) {
  const svc: any = Object.create(AuthService.prototype);
  svc.users = { findById: jest.fn(() => ({ select: async () => user })) };
  svc.workspacesFor = jest.fn(async () => workspaces);
  svc.permissionsFor = jest.fn(async (_user: any, roleIds: string[]) => [`perm:${roleIds.join(',')}`]);
  svc.resolvePrincipalLinks = jest.fn();
  svc.tokens = jest.fn(async (_user: any, _permissions: string[], active: any) => ({
    accessToken: `access:${active.companyId}`,
    refreshToken: `refresh:${active.companyId}`,
  }));
  svc.audits = { create: jest.fn() };
  svc.displayRole = jest.fn(async () => 'SALES_EXECUTIVE');
  return svc;
}

const activeUser = () => ({
  _id: 'u1',
  email: 'person@example.com',
  status: 'active',
  role: 'STAFF',
  companyId: 'comp_a',
  tokenVersion: 0,
  toObject: () => ({ _id: 'u1', email: 'person@example.com', companyId: 'comp_a', role: 'STAFF', passwordHash: 'secret' }),
});

describe('AuthService.switchWorkspace', () => {
  it('switches to a listed workspace and issues tokens for it', async () => {
    const svc = service(activeUser());
    const result: any = await svc.switchWorkspace('u1', 'comp_b');
    expect(result.activeCompanyId).toBe('comp_b');
    expect(result.accessToken).toBe('access:comp_b');
    expect(result.user.companyId).toBe('comp_b');
    expect(result.user.companyName).toBe('Beta Rentals');
    expect(result.user.branchIds).toEqual(['br1']);
    expect(result.user.passwordHash).toBeUndefined();
    expect(svc.audits.create).toHaveBeenCalledWith(
      expect.objectContaining({ companyId: 'comp_b', reason: expect.stringContaining('Beta Rentals') }),
    );
  });

  it('denies a workspace the user does not belong to', async () => {
    await expect(service(activeUser()).switchWorkspace('u1', 'COMP-101')).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('denies a suspended workspace', async () => {
    await expect(service(activeUser()).switchWorkspace('u1', 'comp_s')).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('rejects an inactive user', async () => {
    const svc = service({ ...activeUser(), status: 'blocked' });
    await expect(svc.switchWorkspace('u1', 'comp_b')).rejects.toBeInstanceOf(UnauthorizedException);
  });
});
