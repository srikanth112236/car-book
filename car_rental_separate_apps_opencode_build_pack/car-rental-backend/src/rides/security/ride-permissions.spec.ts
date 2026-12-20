import { ALL_PERMISSIONS } from '../../roles/dto/role.dto';
import { SYSTEM_ROLE_DEFINITIONS } from '../../roles/system-role-definitions';
import { RIDE_ADMIN_PERMISSIONS } from '../contracts/ride-domain';
import { RIDE_ROUTES } from '../contracts/ride-route-manifest';
import { expectedRidePermissionForRoute, isKnownRideAdminPermission } from './ride-rbac.matrix';

function role(name: string): string[] {
  const found = SYSTEM_ROLE_DEFINITIONS.find((definition) => definition.name === name);
  if (!found) throw new Error(`Missing system role: ${name}`);
  return found.permissions;
}

describe('local rides admin permissions + role wiring (Phase 0.5)', () => {
  it('registers every rides admin permission in the global permission catalogue exactly once', () => {
    for (const permission of RIDE_ADMIN_PERMISSIONS) {
      expect({ permission, present: ALL_PERMISSIONS.includes(permission) }).toEqual({ permission, present: true });
      expect({ permission, count: ALL_PERMISSIONS.filter((p) => p === permission).length }).toEqual({
        permission,
        count: 1,
      });
      expect(isKnownRideAdminPermission(permission)).toBe(true);
    }
    // Charter-ride permissions remain untouched alongside the new local-rides permissions.
    expect(ALL_PERMISSIONS).toEqual(expect.arrayContaining(['rides.view', 'rides.manage']));
  });

  it('maps every admin rides route to a registered rides permission and uses each permission', () => {
    const mapped = new Set<string>();
    for (const route of RIDE_ROUTES) {
      const permission = expectedRidePermissionForRoute(route);
      if (route.auth === 'bearerAuth') {
        expect(permission).toBeTruthy();
        expect(isKnownRideAdminPermission(permission as string)).toBe(true);
        expect(ALL_PERMISSIONS).toContain(permission);
        mapped.add(permission as string);
      } else {
        expect(permission).toBeUndefined();
      }
    }
    expect([...mapped].sort()).toEqual([...RIDE_ADMIN_PERMISSIONS].sort());
  });

  it('grants default system roles the intended rides permissions', () => {
    const admin = role('Admin');
    for (const permission of RIDE_ADMIN_PERMISSIONS) {
      expect({ role: 'Admin', permission, granted: admin.includes(permission) }).toEqual({
        role: 'Admin',
        permission,
        granted: true,
      });
    }

    for (const opsRole of ['Dispatcher', 'Branch Manager', 'Fleet Manager']) {
      expect({ role: opsRole, granted: role(opsRole).includes('rides.ops.manage') }).toEqual({
        role: opsRole,
        granted: true,
      });
      expect(role(opsRole)).not.toContain('rides.settlements.manage');
    }

    for (const financeRole of ['Accountant', 'Finance Manager']) {
      expect({ role: financeRole, granted: role(financeRole).includes('rides.settlements.manage') }).toEqual({
        role: financeRole,
        granted: true,
      });
      expect(role(financeRole)).not.toContain('rides.ops.manage');
    }

    for (const restrictedRole of ['Vendor Admin', 'Vendor Staff', 'Customer', 'Driver', 'Booking Agent', 'Sales Executive']) {
      const permissions = role(restrictedRole);
      const ridesAdminGrants = RIDE_ADMIN_PERMISSIONS.filter((permission) => permissions.includes(permission));
      expect({ role: restrictedRole, ridesAdminGrants }).toEqual({ role: restrictedRole, ridesAdminGrants: [] });
    }
  });

  it('keeps all 12 canonical system roles and has no duplicate permissions inside a role', () => {
    expect(SYSTEM_ROLE_DEFINITIONS).toHaveLength(12);
    for (const definition of SYSTEM_ROLE_DEFINITIONS) {
      expect({ role: definition.name, unique: new Set(definition.permissions).size === definition.permissions.length }).toEqual({
        role: definition.name,
        unique: true,
      });
    }
  });
});
