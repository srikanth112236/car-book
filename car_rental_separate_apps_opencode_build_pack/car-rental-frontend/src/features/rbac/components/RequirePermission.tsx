import { Navigate } from 'react-router-dom';
import type { ReactNode } from 'react';
import { useAuthStore } from '@/app/store';
import { useCan, useCanAny } from '@/app/permissions';
import { AccessDenied } from '@/shared/components/feedback/AccessDenied';

/**
 * Permission-gated wrapper. Hides UI without permission;
 * backend remains the authority on every request.
 */
export function RequirePermission({
  permission,
  match = 'all',
  children,
}: {
  permission: string | string[] | readonly string[];
  match?: 'all' | 'any';
  children: ReactNode;
}) {
  const user = useAuthStore((s) => s.user);
  const hydrated = useAuthStore((s) => s.hydrated);
  const canAll = useCan();
  const canAny = useCanAny();
  if (!hydrated) return null;
  if (!user) return <Navigate to="/login" replace />;
  // Permissions array is authoritative (owners carry '*'). Never bypass on role label.
  if (user.isPlatformSuperAdmin === true || user.role === 'SUPERADMIN') {
    return <>{children}</>;
  }

  const hasAccess = match === 'any' ? canAny(permission) : canAll(permission);
  if (!hasAccess) {
    const list = Array.isArray(permission) ? (permission as string[]).join(', ') : (permission as string);
    return <AccessDenied permission={list} />;
  }
  return <>{children}</>;
}
