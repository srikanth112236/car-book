import { ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  MARKETPLACE_CAPABILITY_DEFINITIONS,
  MARKETPLACE_MATRIX_ROLE_KEYS,
  MARKETPLACE_ROLE_DEFINITIONS,
  capabilitiesForRole,
  marketplaceCapabilityMatrix,
  roleHasMarketplaceCapability,
  type MarketplaceCapability,
} from './marketplace-capabilities';
import { MarketplaceCapabilityGuard, RequireMarketplaceCapability } from '../guards/marketplace-capability.guard';

const ALL = MARKETPLACE_CAPABILITY_DEFINITIONS.map((def) => def.key) as MarketplaceCapability[];

describe('marketplace capability matrix', () => {
  it('covers every canonical role with a complete boolean row for every capability', () => {
    const payload = marketplaceCapabilityMatrix();
    expect(MARKETPLACE_MATRIX_ROLE_KEYS).toHaveLength(12);
    expect(payload.roles.map((r) => r.key).sort()).toEqual([...MARKETPLACE_MATRIX_ROLE_KEYS].sort());
    expect(new Set(payload.capabilities.map((c) => c.key)).size).toBe(payload.capabilities.length);
    for (const key of MARKETPLACE_MATRIX_ROLE_KEYS) {
      const row = payload.matrix[key];
      expect(row).toBeDefined();
      expect(Object.keys(row).sort()).toEqual([...ALL].sort());
      for (const capability of ALL) expect(typeof row[capability]).toBe('boolean');
    }
    for (const role of MARKETPLACE_ROLE_DEFINITIONS) {
      const listed = payload.roles.find((r) => r.key === role.key)!;
      for (const capability of ALL) {
        expect(listed.capabilities.includes(capability)).toBe(payload.matrix[role.key][capability]);
      }
    }
  });

  it('gives platform and tenant admin every capability', () => {
    for (const capability of ALL) {
      expect(roleHasMarketplaceCapability('SUPERADMIN', capability)).toBe(true);
      expect(roleHasMarketplaceCapability('TENANT_ADMIN', capability)).toBe(true);
      expect(capabilitiesForRole('SUPERADMIN')).toEqual(expect.arrayContaining(ALL));
    }
  });

  it('keeps customers to discover, book, alerts, own bookings and chat', () => {
    expect(capabilitiesForRole('CUSTOMER').sort()).toEqual(
      [
        'marketplace.alerts.manage',
        'marketplace.book',
        'marketplace.bookings.view_own',
        'marketplace.browse',
        'marketplace.chat',
      ].sort(),
    );
    for (const denied of [
      'marketplace.listings.create',
      'marketplace.listings.edit_own',
      'marketplace.listings.view_all',
      'marketplace.bookings.view_all',
      'marketplace.bookings.accept',
      'marketplace.driver.view',
      'marketplace.sellers.manage',
    ] as MarketplaceCapability[]) {
      expect(roleHasMarketplaceCapability('CUSTOMER', denied)).toBe(false);
    }
  });

  it('lets seller workspaces list and accept bookings without tenant-wide visibility', () => {
    for (const role of ['VENDOR_ADMIN', 'VENDOR_STAFF']) {
      expect(roleHasMarketplaceCapability(role, 'marketplace.listings.create')).toBe(true);
      expect(roleHasMarketplaceCapability(role, 'marketplace.listings.edit_own')).toBe(true);
      expect(roleHasMarketplaceCapability(role, 'marketplace.bookings.accept')).toBe(true);
      expect(roleHasMarketplaceCapability(role, 'marketplace.driver.view')).toBe(true);
      expect(roleHasMarketplaceCapability(role, 'marketplace.listings.view_all')).toBe(false);
      expect(roleHasMarketplaceCapability(role, 'marketplace.listings.moderate')).toBe(false);
      expect(roleHasMarketplaceCapability(role, 'marketplace.sellers.manage')).toBe(false);
    }
    expect(roleHasMarketplaceCapability('VENDOR_ADMIN', 'marketplace.bookings.cancel')).toBe(true);
    expect(roleHasMarketplaceCapability('VENDOR_STAFF', 'marketplace.bookings.cancel')).toBe(false);
  });

  it('separates tenant staff, platform support, billing and sales partner duties', () => {
    expect(roleHasMarketplaceCapability('STAFF', 'marketplace.listings.view_all')).toBe(true);
    expect(roleHasMarketplaceCapability('STAFF', 'marketplace.bookings.view_all')).toBe(true);
    expect(roleHasMarketplaceCapability('STAFF', 'marketplace.listings.create')).toBe(false);
    expect(roleHasMarketplaceCapability('STAFF', 'marketplace.bookings.accept')).toBe(false);

    expect(roleHasMarketplaceCapability('SUPPORT_ENGINEER', 'marketplace.disputes.manage')).toBe(true);
    expect(roleHasMarketplaceCapability('SUPPORT_ENGINEER', 'marketplace.bookings.accept')).toBe(false);

    expect(roleHasMarketplaceCapability('BILLING_MANAGER', 'marketplace.settlements.view')).toBe(true);
    expect(roleHasMarketplaceCapability('BILLING_MANAGER', 'marketplace.listings.view_all')).toBe(false);

    expect(roleHasMarketplaceCapability('SALES_PARTNER', 'marketplace.book')).toBe(true);
    expect(roleHasMarketplaceCapability('SALES_PARTNER', 'marketplace.bookings.view_all')).toBe(false);
  });

  it('handles aliases, casing and anonymous callers without granting access', () => {
    expect(capabilitiesForRole(null)).toEqual([]);
    expect(capabilitiesForRole('')).toEqual([]);
    expect(roleHasMarketplaceCapability(undefined, 'marketplace.browse')).toBe(false);
    expect(roleHasMarketplaceCapability('vendor', 'marketplace.listings.create')).toBe(true);
    expect(roleHasMarketplaceCapability('customer', 'marketplace.bookings.view_all')).toBe(false);
    expect(roleHasMarketplaceCapability('Driver', 'marketplace.browse')).toBe(true);
  });

  it('guard allows unmarked handlers, wildcard permissions and grants, denies others', () => {
    const reflector = { getAllAndOverride: jest.fn() };
    const guard = new MarketplaceCapabilityGuard(reflector as unknown as Reflector);
    const context = (user: any) =>
      ({
        getHandler: () => ({}),
        getClass: () => ({}),
        switchToHttp: () => ({ getRequest: () => ({ user }) }),
      }) as any;

    reflector.getAllAndOverride.mockReturnValue(undefined);
    expect(guard.canActivate(context({ role: 'CUSTOMER' }))).toBe(true);

    reflector.getAllAndOverride.mockReturnValue('marketplace.listings.create');
    expect(guard.canActivate(context({ role: 'VENDOR_ADMIN', permissions: [] }))).toBe(true);
    expect(guard.canActivate(context({ role: 'STAFF', permissions: ['*'] }))).toBe(true);
    expect(guard.canActivate(context({ role: 'TENANT_ADMIN', permissions: [] }))).toBe(true);
    expect(guard.canActivate(context({ role: 'SUPERADMIN', isPlatformSuperAdmin: true, permissions: [] }))).toBe(true);
    expect(guard.canActivate(context(undefined))).toBe(false);
    expect(() => guard.canActivate(context({ role: 'CUSTOMER', permissions: [] }))).toThrow(ForbiddenException);
    expect(() => guard.canActivate(context({ role: 'DRIVER', permissions: ['bookings.view'] }))).toThrow(
      ForbiddenException,
    );

    // Decorator metadata key matches the guard lookup key.
    expect(RequireMarketplaceCapability('marketplace.book')).toBeDefined();

    // Arrays allow any-of capabilities (e.g. read-own OR read-all).
    reflector.getAllAndOverride.mockReturnValue([
      'marketplace.listings.edit_own',
      'marketplace.listings.view_all',
    ]);
    expect(guard.canActivate(context({ role: 'VENDOR_ADMIN', permissions: [] }))).toBe(true);
    expect(guard.canActivate(context({ role: 'STAFF', permissions: [] }))).toBe(true);
    expect(() => guard.canActivate(context({ role: 'CUSTOMER', permissions: [] }))).toThrow(
      ForbiddenException,
    );
  });
});
