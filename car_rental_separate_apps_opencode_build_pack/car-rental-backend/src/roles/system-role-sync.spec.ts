import { RolesService } from './roles.service';
import { SYSTEM_ROLE_DEFINITIONS } from './system-role-definitions';

function buildRoles(rows: any[] = []) {
  const model: any = {
    find: jest.fn(() => ({ lean: async () => rows })),
    findOne: jest.fn(async () => null),
    create: jest.fn(async (doc: any) => ({ _id: `role-${doc.name}`, ...doc })),
  };
  const users: any = { countDocuments: jest.fn(), updateMany: jest.fn() };
  const audit: any = { write: jest.fn(async () => undefined) };
  return { svc: new RolesService(model, users, audit), model, audit };
}

describe('system role sync (Phase 8)', () => {
  it('declares the canonical system roles and syncs Vendor Staff marketplace permissions', () => {
    expect(SYSTEM_ROLE_DEFINITIONS).toHaveLength(12);
    const names = SYSTEM_ROLE_DEFINITIONS.map((role) => role.name);
    expect(names).toEqual(
      expect.arrayContaining([
        'Admin',
        'Vendor Admin',
        'Vendor Staff',
        'Customer',
        'Driver',
        'Branch Manager',
        'Fleet Manager',
        'Booking Agent',
        'Dispatcher',
        'Accountant',
        'Sales Executive',
        'Finance Manager',
      ]),
    );
    const staff = SYSTEM_ROLE_DEFINITIONS.find((role) => role.name === 'Vendor Staff')!;
    expect(staff.permissions).toEqual(
      expect.arrayContaining(['marketplace.listings.view', 'marketplace.listings.manage', 'marketplace.oneway.manage']),
    );
    expect(staff.permissions).not.toContain('marketplace.settlements.view');
    expect(staff.permissions).not.toContain('marketplace.disputes.manage');
  });

  it('treats an Admin wildcard role as in sync and detects missing marketplace permissions', async () => {
    const rows = [
      { name: 'Admin', permissions: ['*'] },
      { name: 'Vendor Staff', permissions: ['bookings.view', 'bookings.edit'] },
    ];
    const { svc } = buildRoles(rows);
    const status = await svc.systemRoleSyncStatus('comp_1');
    expect(status.applies).toBe(true);
    expect(status.totalRoles).toBe(12);
    expect(status.inSync).toBe(false);
    const admin = status.roles.find((role: any) => role.name === 'Admin');
    expect(admin.inSync).toBe(true);
    expect(admin.missingPermissions).toEqual([]);
    const staff = status.roles.find((role: any) => role.name === 'Vendor Staff');
    expect(staff.inSync).toBe(false);
    expect(staff.missingPermissions).toEqual(
      expect.arrayContaining(['marketplace.listings.manage', 'marketplace.oneway.manage']),
    );
    expect(status.outOfSync).toBe(11);
  });

  it('reports drift when a role has extra permissions and skips platform workspace', async () => {
    const rows = SYSTEM_ROLE_DEFINITIONS.map((role) => ({
      name: role.name,
      permissions: role.name === 'Admin' ? ['*'] : role.permissions,
    }));
    rows[1] = { name: 'Vendor Admin', permissions: [...rows[1].permissions, 'settings.manage'] };
    const { svc } = buildRoles(rows);
    const status = await svc.systemRoleSyncStatus('comp_1');
    expect(status.inSync).toBe(false);
    expect(status.outOfSync).toBe(1);
    expect(status.roles.find((role: any) => role.name === 'Vendor Admin').extraPermissions).toEqual([
      'settings.manage',
    ]);

    const platform = await svc.systemRoleSyncStatus('platform_global');
    expect(platform).toEqual(
      expect.objectContaining({ applies: false, inSync: true, totalRoles: 0, outOfSync: 0, roles: [] }),
    );
  });

  it('reconciles all system roles and writes an audit entry', async () => {
    const { svc, audit, model } = buildRoles([]);
    const after = {
      companyId: 'comp_1',
      applies: true,
      inSync: true,
      totalRoles: 12,
      outOfSync: 0,
      roles: [],
    };
    jest.spyOn(svc, 'systemRoleSyncStatus').mockResolvedValue(after as any);
    const res = await svc.syncSystemRoles('comp_1', 'actor-1');
    // 12 system role definitions are ensured (Admin + 11 canonical definitions).
    expect(model.create).toHaveBeenCalledTimes(12);
    expect(res).toEqual({ success: true, ...after });
    expect(audit.write).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'comp_1',
        actorId: 'actor-1',
        action: 'roles.synced',
        after: { totalRoles: 12, outOfSync: 0 },
      }),
    );
    await expect(svc.syncSystemRoles('platform_global', 'actor-1')).rejects.toThrow(/tenant workspace/i);
  });
});
