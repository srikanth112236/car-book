import { Navigate } from 'react-router-dom';
import type { ReactNode } from 'react';
import { useAuthStore } from '@/app/store';
import { AccessDenied } from '@/shared/components/feedback/AccessDenied';

const normalizeRole = (r?: string) => (r || '').toLowerCase().replace(/[\s_-]+/g, '');

/**
 * Role-gated wrapper. Backend remains the authority; this only hides UI.
 */
export function RequireRole({ roles, children }: { roles: string | string[]; children: ReactNode }) {
  const user = useAuthStore((s) => s.user);
  const hydrated = useAuthStore((s) => s.hydrated);
  if (!hydrated) return null;
  if (!user) return <Navigate to="/login" replace />;
  if (user.isPlatformSuperAdmin) return <>{children}</>;

  const want = (Array.isArray(roles) ? roles : [roles]).map(normalizeRole);
  const userRoles = [
    user.role,
    ...(user as any).roles ?? [],
    ...((user.roleIds || []) as string[]),
  ].filter(Boolean) as string[];

  if (user.isDriver || (user as any).driverId) {
    userRoles.push('DRIVER', 'Driver');
  }

  const have = userRoles.map(normalizeRole);

  const ok =
    have.includes('superadmin') ||
    have.includes('tenantadmin') ||
    have.includes('admin') ||
    want.some((w) => have.includes(w));

  if (!ok) {
    const displayList = Array.isArray(roles) ? roles.join(', ') : roles;
    return <AccessDenied permission={displayList} />;
  }
  return <>{children}</>;
}
