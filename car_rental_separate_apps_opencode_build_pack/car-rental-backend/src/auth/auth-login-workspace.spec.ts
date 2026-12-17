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

  const customerCandidate = (id: string, companyId: string) => ({
    _id: id,
    companyId,
    email: 'asha@example.com',
    phone: '',
    name: 'Asha Customer',
    role: 'CUSTOMER',
    status: 'active',
    passwordHash,
    failedLoginAttempts: 0,
    mfaEnabled: false,
  });

  it('returns a typed workspace picker for a shared customer email once the password matches', async () => {
    const svc = serviceWith([
      customerCandidate('cu1', 'comp_alpha'),
      customerCandidate('cu2', 'comp_beta'),
    ]);
    const result: any = await svc.login('asha@example.com', 'correct-horse', 'CUSTOMER');
    expect(result.requiresWorkspaceSelection).toBe(true);
    expect(result.code).toBe('AMBIGUOUS_WORKSPACE');
    expect(result.accessToken).toBeUndefined();
    expect(result.message).toMatch(/more than one workspace/i);
    expect(result.workspaces.map((w: any) => w.companyId).sort()).toEqual(['comp_alpha', 'comp_beta']);
  });

  it('rejects a wrong customer password without revealing workspaces', async () => {
    const svc = serviceWith([
      customerCandidate('cu1', 'comp_alpha'),
      customerCandidate('cu2', 'comp_beta'),
    ]);
    await expect(svc.login('asha@example.com', 'wrong-password', 'CUSTOMER')).rejects.toThrow(/Invalid credentials/);
  });

  it('signs in directly when only one tenant holds the customer password', async () => {
    const otherHash = await bcrypt.hash('another-password', 4);
    const svc = serviceWith([
      { ...customerCandidate('cu1', 'comp_alpha') },
      { ...customerCandidate('cu2', 'comp_beta'), passwordHash: otherHash },
    ]);
    const who: any = { companyId: 'comp_alpha' };
    svc.jwt = { signAsync: jest.fn(async (payload: any) => `token-${payload.companyId}`) };
    svc.config = { get: jest.fn(() => 'test-secret') };
    svc.redis = { getClient: () => null };
    svc.users.db = {
      collection: jest.fn(() => ({ findOne: jest.fn(async () => null) })),
    };
    const result: any = await svc.login('asha@example.com', 'correct-horse', 'CUSTOMER');
    expect(result.accessToken).toBe('token-comp_alpha');
    expect(result.user.companyId).toBe('comp_alpha');
    expect(result.requiresWorkspaceSelection).toBeUndefined();
  });

  it('pins the login to the workspace named by a company slug link', async () => {
    const svc: any = serviceWith([
      candidate('u1', 'comp_demo'),
      { ...customerCandidate('cu2', 'comp_beta'), email: 'asha@example.com' },
    ]);
    const allCandidates = [
      { ...customerCandidate('cu1', 'comp_alpha') },
      { ...customerCandidate('cu2', 'comp_beta') },
    ];
    svc.users.find = jest.fn((filter: any) => ({
      select: () => ({
        lean: async () =>
          allCandidates.filter((c) => !filter?.companyId || c.companyId === filter.companyId),
      }),
    }));
    const tenantLookup = jest.fn(async (filter: any) =>
      filter?.slug === 'sunset-rentals' ? { companyId: 'comp_beta' } : null,
    );
    svc.users.db = {
      collection: jest.fn((name: string) => ({
        findOne: name === 'tenants' ? tenantLookup : jest.fn(async () => null),
      })),
    };
    svc.jwt = { signAsync: jest.fn(async (payload: any) => `token-${payload.companyId}`) };
    svc.config = { get: jest.fn(() => 'test-secret') };
    svc.redis = { getClient: () => null };

    const result: any = await svc.login('asha@example.com', 'correct-horse', 'CUSTOMER', {}, undefined, undefined, 'Sunset-Rentals');
    expect(tenantLookup).toHaveBeenCalledWith({ slug: 'sunset-rentals' }, { projection: { companyId: 1 } });
    expect(result.accessToken).toBe('token-comp_beta');
    expect(result.user.companyId).toBe('comp_beta');
    expect(result.requiresWorkspaceSelection).toBeUndefined();
  });

  it('rejects an unknown company slug with a helpful message', async () => {
    const svc: any = serviceWith([]);
    svc.users.db = {
      collection: jest.fn(() => ({ findOne: jest.fn(async () => null) })),
    };
    await expect(
      svc.login('asha@example.com', 'correct-horse', 'CUSTOMER', {}, undefined, undefined, 'no-such-workspace'),
    ).rejects.toThrow(/No workspace matches that company link/i);
  });
});
