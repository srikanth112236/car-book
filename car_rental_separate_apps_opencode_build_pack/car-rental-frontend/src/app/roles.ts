export const PLATFORM_ROLES = ['SUPERADMIN', 'SUPPORT_ENGINEER', 'BILLING_MANAGER', 'SALES_PARTNER'] as const;
export const TENANT_ROLES = ['TENANT_ADMIN', 'STAFF', 'SALES_EXECUTIVE', 'SALES_REP', 'DRIVER', 'CUSTOMER', 'VENDOR_ADMIN', 'VENDOR_STAFF'] as const;
export type Role = (typeof PLATFORM_ROLES)[number] | (typeof TENANT_ROLES)[number];

const ALIASES: Record<string, Role> = {
  ADMIN: 'TENANT_ADMIN', OWNER: 'TENANT_ADMIN', TENANTADMIN: 'TENANT_ADMIN',
  PARTNER: 'SALES_PARTNER', SALESPARTNER: 'SALES_PARTNER',
  SALES: 'SALES_EXECUTIVE', SALESEXECUTIVE: 'SALES_EXECUTIVE', SALESREP: 'SALES_REP',
  SUPPORT: 'SUPPORT_ENGINEER', BILLING: 'BILLING_MANAGER', BILLINGMANAGER: 'BILLING_MANAGER',
  DRIVER: 'DRIVER', CUSTOMER: 'CUSTOMER', STAFF: 'STAFF',
  VENDOR: 'VENDOR_ADMIN', VENDORADMIN: 'VENDOR_ADMIN', VENDORSTAFF: 'VENDOR_STAFF', SELLER: 'VENDOR_ADMIN',
};

export function normalizeRole(value?: string | null, isPlatformSuperAdmin = false): Role {
  if (isPlatformSuperAdmin) return 'SUPERADMIN';
  const raw = String(value || '').trim().toUpperCase();
  if (!raw) return 'TENANT_ADMIN';
  if ((PLATFORM_ROLES as readonly string[]).includes(raw)) return raw as Role;
  if ((TENANT_ROLES as readonly string[]).includes(raw)) return raw as Role;
  return ALIASES[raw.replace(/[^A-Z0-9]/g, '')] || 'STAFF';
}

export function isPlatformRole(value?: string | null, isPlatformSuperAdmin = false): boolean {
  return (PLATFORM_ROLES as readonly string[]).includes(normalizeRole(value, isPlatformSuperAdmin));
}

export function isSalesRole(value?: string | null): boolean {
  const role = normalizeRole(value);
  return role === 'SALES_EXECUTIVE' || role === 'SALES_REP';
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
