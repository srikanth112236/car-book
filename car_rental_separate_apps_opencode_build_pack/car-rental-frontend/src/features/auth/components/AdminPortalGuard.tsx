import { Navigate, useLocation } from 'react-router-dom';
import type { ReactNode } from 'react';
import { useAuthStore } from '@/app/store';
import { AccessDenied } from '@/shared/components/feedback/AccessDenied';
import { isSalesRole, normalizeRole } from '@/app/roles';

/**
 * Portal boundary for /admin. Permission checks remain inside each route, but
 * Sales, Driver, Customer and Finance-only roles must never land in the
 * operational admin shell just because they can view a related record.
 */
export function AdminPortalGuard({ children }: { children: ReactNode }) {
  const user = useAuthStore((s) => s.user);
  const hydrated = useAuthStore((s) => s.hydrated);
  const location = useLocation();

  if (!hydrated) return null;
  if (!user) return <Navigate to="/login" replace />;

  // Platform identities have no tenant workspace. Sending them to the tenant
  // shell shows empty data and the wrong navigation; keep them on the platform
  // console instead.
  if (user.isPlatformSuperAdmin === true) {
    return <Navigate to="/superadmin/dashboard" replace />;
  }

  const role = normalizeRole(user.role, false);
  const isOwner = (user as any).isTenantAdmin === true || role === 'TENANT_ADMIN';

  if (isOwner) return <>{children}</>;

  if (isSalesRole(role)) return <Navigate to="/sales/dashboard" replace />;
  if (role === 'DRIVER' || (user as any).isDriver || (user as any).driverId) {
    return <Navigate to="/driver/duty" replace />;
  }
  if (role === 'CUSTOMER') return <Navigate to="/customer/dashboard" replace />;

  if (role === 'BILLING_MANAGER') {
    const segment = location.pathname.replace(/^\/admin\/?/, '').split('/')[0];
    const financeRoutes = new Set([
      '',
      'dashboard',
      'finance',
      'payments',
      'invoices',
      'driver-payroll',
      'operational-expenses',
      'payment-reminders',
      'revenue-collections',
      'reports',
      'profile',
      'notifications',
    ]);
    if (!financeRoutes.has(segment)) {
      return <AccessDenied permission="finance-only admin workspace" />;
    }
  }

  return <>{children}</>;
}
