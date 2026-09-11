import { useAuthStore } from '@/app/store';

/** Decode the (unverified) JWT payload for UI gating only. Backend enforces. */
export function permissionsFromToken(token?: string): string[] {
  if (!token) return [];
  try {
    const payload = JSON.parse(atob(token.split('.')[1] ?? ''));
    return Array.isArray(payload.permissions) ? payload.permissions : [];
  } catch {
    return [];
  }
}

/**
 * UI-only permission check. Every real check happens server-side.
 * The permissions array is authoritative — real tenant owners carry '*'.
 * Never bypass on the role label: legacy staff rows may carry role='TENANT_ADMIN'
 * while holding only custom roleIds (e.g. sales).
 */
export function useCan() {
  const user = useAuthStore((s) => s.user);
  const permissions = useAuthStore((s) => s.permissions);
  return (perm: string | readonly string[] | string[]) => {
    if (user?.isPlatformSuperAdmin === true || user?.role === 'SUPERADMIN') {
      return true;
    }
    if (permissions.includes('*')) return true;
    const list: readonly string[] = typeof perm === 'string' ? [perm] : perm;
    return list.every((p) => permissions.includes(p));
  };
}

/** Check if current user has AT LEAST ONE of the specified permissions. */
export function useCanAny() {
  const user = useAuthStore((s) => s.user);
  const permissions = useAuthStore((s) => s.permissions);
  return (perm: string | readonly string[] | string[]) => {
    if (user?.isPlatformSuperAdmin === true || user?.role === 'SUPERADMIN') {
      return true;
    }
    if (permissions.includes('*')) return true;
    const list: readonly string[] = typeof perm === 'string' ? [perm] : perm;
    return list.some((p) => permissions.includes(p));
  };
}
