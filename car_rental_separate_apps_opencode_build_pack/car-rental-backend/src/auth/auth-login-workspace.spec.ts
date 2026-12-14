import * as bcrypt from 'bcryptjs';
import { AuthService } from './auth.service';

describe('AuthService login with same email in multiple tenants', () => {
  let passwordHash: string;

  beforeAll(async () => {
    passwordHash = await bcrypt.hash('correct-horse', 4);
  });

  function serviceWith(candidates: any[]) {
    const svc: any = Object.create(AuthService.prototype);
    svc.users = {
      find: jest.fn(() => ({ select: () => ({ lean: async () => candidates }) })),
      updateOne: jest.fn().mockResolvedValue({ modifiedCount: 1 }),
      db: { collection: jest.fn() },
    };
    svc.audits = { create: jest.fn().mockResolvedValue({}) };
    svc.workspacesFor = jest.fn(async (u: any) => [
      { companyId: u.companyId, name: u.companyId, slug: undefined, status: 'active', roleIds: [], branchIds: [], allBranches: false, isOwner: false, isLegacy: true },
    ]);
    return svc;
  }

  const candidate = (id: string, companyId: string) => ({
    _id: id,
    companyId,
    email: 'shared@example.com',
    phone: '9999999999',
    name: 'Shared User',
    role: 'SALES_EXECUTIVE',
    status: 'active',
    passwordHash,
    failedLoginAttempts: 0,
  });

  it('returns a workspace picker when the password matches accounts in 2 tenants', async () => {
    const svc = serviceWith([candidate('u1', 'comp_demo'), candidate('u2', 'comp_other')]);
    const result: any = await svc.login('shared@example.com', 'correct-horse');
    expect(result.requiresWorkspaceSelection).toBe(true);
    expect(result.accessToken).toBeUndefined();
    expect(result.workspaces.map((w: any) => w.companyId).sort()).toEqual(['comp_demo', 'comp_other']);
  });

  it('rejects a wrong password instead of revealing workspaces', async () => {
    const svc = serviceWith([candidate('u1', 'comp_demo'), candidate('u2', 'comp_other')]);
    await expect(svc.login('shared@example.com', 'wrong-password')).rejects.toThrow(/Invalid credentials/);
  });
});
