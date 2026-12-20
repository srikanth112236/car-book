import { isPlatformAccount, isPlatformRole, isPlatformRoleName, isSalesRole, landingForRole, normalizeRole } from './roles';

describe('canonical roles', () => {
  it('normalizes legacy aliases', () => {
    expect(normalizeRole('ADMIN')).toBe('TENANT_ADMIN');
    expect(normalizeRole('PARTNER')).toBe('SALES_PARTNER');
    expect(normalizeRole('SUPPORT')).toBe('SUPPORT_ENGINEER');
    expect(normalizeRole('SALES')).toBe('SALES_EXECUTIVE');
    expect(normalizeRole('SALES_REP')).toBe('SALES_REP');
    expect(normalizeRole('VENDOR')).toBe('VENDOR_ADMIN');
    expect(normalizeRole('Vendor Staff')).toBe('VENDOR_STAFF');
  });

  it('treats platform identities separately', () => {
    expect(isPlatformRole('SUPERADMIN')).toBe(true);
    expect(isPlatformRole('SUPPORT_ENGINEER')).toBe(true);
    expect(isPlatformRole('TENANT_ADMIN')).toBe(false);
    expect(isSalesRole('SALES_EXECUTIVE')).toBe(true);
  });

  it('has one landing path per canonical role', () => {
    expect(landingForRole('SUPERADMIN')).toBe('/superadmin/dashboard');
    expect(landingForRole('SUPPORT_ENGINEER')).toBe('/support/workspace');
    expect(landingForRole('BILLING_MANAGER')).toBe('/superadmin/payouts-settlements');
    expect(landingForRole('SALES_PARTNER')).toBe('/partner/dashboard');
    expect(landingForRole('DRIVER')).toBe('/driver/duty');
    expect(landingForRole('CUSTOMER')).toBe('/customer/dashboard');
    expect(landingForRole('SALES_EXECUTIVE')).toBe('/sales/dashboard');
    expect(landingForRole('TENANT_ADMIN')).toBe('/admin/dashboard');
    expect(landingForRole('VENDOR_ADMIN')).toBe('/vendor/dashboard');
    expect(landingForRole('VENDOR_STAFF')).toBe('/vendor/bookings');
  });

  it('recognises platform accounts by workspace, not by role label', () => {
    expect(isPlatformAccount('platform_global', false)).toBe(true);
    expect(isPlatformAccount('comp_acme', false)).toBe(false);
    expect(isPlatformAccount('comp_acme', true)).toBe(true);
  });

  it('reserves platform role names for platform staff', () => {
    expect(isPlatformRoleName('SUPERADMIN')).toBe(true);
    expect(isPlatformRoleName('Billing Manager')).toBe(true);
    expect(isPlatformRoleName('Support')).toBe(true);
    expect(isPlatformRoleName('Sales Partner')).toBe(true);
    expect(isPlatformRoleName('Branch Manager')).toBe(false);
    expect(isPlatformRoleName('Dispatcher')).toBe(false);
  });
});
