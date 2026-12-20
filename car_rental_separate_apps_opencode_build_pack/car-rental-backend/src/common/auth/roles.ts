/**
 * Canonical role model. Every auth payload, guard, socket room and UI nav must
 * use these values. Aliases from legacy rows are normalised here, once.
 */
export const PLATFORM_ROLES = [
  'SUPERADMIN',
  'SUPPORT_ENGINEER',
  'BILLING_MANAGER',
  'SALES_PARTNER',
] as const;

export const TENANT_ROLES = [
  'TENANT_ADMIN',
  'STAFF',
  'SALES_EXECUTIVE',
  'SALES_REP',
  'DRIVER',
  'CUSTOMER',
  // Marketplace seller workspace roles (tenant seller, sub-vendor or independent).
  'VENDOR_ADMIN',
  'VENDOR_STAFF',
] as const;

export type PlatformRole = (typeof PLATFORM_ROLES)[number];
export type TenantRole = (typeof TENANT_ROLES)[number];
export type CanonicalRole = PlatformRole | TenantRole;

const ALIASES: Record<string, CanonicalRole> = {
  ADMIN: 'TENANT_ADMIN',
  OWNER: 'TENANT_ADMIN',
  TENANTADMIN: 'TENANT_ADMIN',
  PARTNER: 'SALES_PARTNER',
  SALESPARTNER: 'SALES_PARTNER',
  SALES: 'SALES_EXECUTIVE',
  SALESEXECUTIVE: 'SALES_EXECUTIVE',
  SALESREP: 'SALES_REP',
  SUPPORT: 'SUPPORT_ENGINEER',
  BILLING: 'BILLING_MANAGER',
  BILLINGMANAGER: 'BILLING_MANAGER',
  DRIVER: 'DRIVER',
  CUSTOMER: 'CUSTOMER',
  STAFF: 'STAFF',
  VENDOR: 'VENDOR_ADMIN',
  VENDORADMIN: 'VENDOR_ADMIN',
  VENDORSTAFF: 'VENDOR_STAFF',
  SELLER: 'VENDOR_ADMIN',
};

export function normalizeRole(value?: string | null, isPlatformSuperAdmin = false): CanonicalRole {
  if (isPlatformSuperAdmin) return 'SUPERADMIN';
  const raw = String(value || '').trim().toUpperCase();
  if (!raw) return 'TENANT_ADMIN';
  if ((PLATFORM_ROLES as readonly string[]).includes(raw)) return raw as PlatformRole;
  if ((TENANT_ROLES as readonly string[]).includes(raw)) return raw as TenantRole;
  const compact = raw.replace(/[^A-Z0-9]/g, '');
  return ALIASES[compact] || 'STAFF';
}

export function isPlatformRole(value?: string | null, isPlatformSuperAdmin = false): boolean {
  return (PLATFORM_ROLES as readonly string[]).includes(normalizeRole(value, isPlatformSuperAdmin));
}

export function isTenantRole(value?: string | null): boolean {
  return (TENANT_ROLES as readonly string[]).includes(normalizeRole(value));
}

export function isPlatformSuperAdminKind(value?: string | null, flag = false): boolean {
  return flag || normalizeRole(value, flag) === 'SUPERADMIN';
}

/**
 * A platform identity is an explicit SuperAdmin or an account that lives in the
 * platform workspace. A tenant role whose *name* happens to be "Support" or
 * "Billing Manager" must never be treated as platform staff.
 */
export function isPlatformAccount(companyId?: string | null, isPlatformSuperAdmin = false): boolean {
  if (isPlatformSuperAdmin) return true;
  const company = String(companyId || '').trim();
  if (!company) return false;
  return company === 'platform_global';
}

/**
 * True when a role *name* would collide with a platform role name. Used to stop
 * tenants creating roles called "SUPERADMIN" / "Billing Manager".
 */
export function isPlatformRoleName(value?: string | null): boolean {
  const compact = String(value || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  return [
    'SUPERADMIN',
    'SUPPORTENGINEER',
    'SUPPORT',
    'BILLINGMANAGER',
    'BILLING',
    'SALESPARTNER',
    'PARTNER',
  ].includes(compact);
}

export function isSalesRole(value?: string | null): boolean {
  const role = normalizeRole(value);
  return role === 'SALES_EXECUTIVE' || role === 'SALES_REP';
}

export function isTenantAdminRole(value?: string | null): boolean {
  return normalizeRole(value) === 'TENANT_ADMIN';
}

export function landingForRole(value?: string | null, isPlatformSuperAdmin = false): string {
  const role = normalizeRole(value, isPlatformSuperAdmin);
  if (role === 'SUPERADMIN') return '/superadmin/dashboard';
  if (role === 'SUPPORT_ENGINEER') return '/support/workspace';
  if (role === 'BILLING_MANAGER') return '/superadmin/payouts-settlements';
  if (role === 'SALES_PARTNER') return '/partner/dashboard';
  if (role === 'DRIVER') return '/driver/duty';
  if (role === 'CUSTOMER') return '/customer/dashboard';
  if (role === 'VENDOR_ADMIN') return '/vendor/dashboard';
  if (role === 'VENDOR_STAFF') return '/vendor/bookings';
  if (role === 'SALES_EXECUTIVE' || role === 'SALES_REP') return '/sales/dashboard';
  return '/admin/dashboard';
}
