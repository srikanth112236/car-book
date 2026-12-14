import { Navigate } from 'react-router-dom';
import type { ReactNode } from 'react';
import { useAuthStore } from '@/app/store';
import { useCan, useCanAny } from '@/app/permissions';
import { useEntitlements } from '@/app/entitlements';
import { normalizeRole } from '@/app/roles';
import { AccessDenied } from '@/shared/components/feedback/AccessDenied';

type Props = {
  permission?: string | string[] | readonly string[];
  match?: 'all' | 'any';
  roles?: string | string[];
  feature?: string;
  branchId?: string;
  branchMode?: 'any' | 'all';
  children: ReactNode;
};

/**
 * Single access gate for routes.
 * Order: authentication → platform role → role → permission → entitlement → branch.
 * Backend remains the final authority.
 */
export function RequireAccess({
  permission,
  match = 'all',
  roles,
  feature,
  branchId,
  branchMode = 'any',
  children,
}: Props) {
  const user = useAuthStore((s) => s.user);
  const hydrated = useAuthStore((s) => s.hydrated);
  const canAll = useCan();
  const canAny = useCanAny();
  const { feature: enabled, entitlements, loading } = useEntitlements();

  if (!hydrated) return null;
  if (!user) return <Navigate to="/login" replace />;

  const isPlatformSuperAdmin = user.isPlatformSuperAdmin === true || user.role === 'SUPERADMIN';
  if (isPlatformSuperAdmin) return <>{children}</>;

  const role = normalizeRole(user.role, false);
  if (roles) {
    const wanted = (Array.isArray(roles) ? roles : [roles]).map((r) => normalizeRole(r));
    if (!wanted.includes(role)) {
      return <AccessDenied permission={`role: ${wanted.join(', ')}`} reason="role" />;
    }
  }

  if (permission) {
    const ok = match === 'any' ? canAny(permission) : canAll(permission);
    if (!ok) {
      const list = Array.isArray(permission) ? (permission as string[]).join(', ') : String(permission);
      return <AccessDenied permission={list} reason="permission" />;
    }
  }

  if (feature) {
    if (loading) return <div className="p-6 text-sm text-ink-mute">Checking plan access…</div>;
    if (!enabled(feature)) {
      return (
        <AccessDenied
          permission={feature}
          reason="entitlement"
          planName={entitlements?.plan?.name}
        />
      );
    }
  }

  if (branchId) {
    const allBranches = Boolean(user.allBranches);
    const branchIds = (user.branchIds || []).map(String);
    const ok = branchMode === 'all' ? allBranches : allBranches || branchIds.includes(String(branchId));
    if (!ok) return <AccessDenied permission={`branch ${branchId}`} reason="branch" />;
  }

  return <>{children}</>;
}
