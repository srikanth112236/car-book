import type { ReactNode } from 'react';
import { RequireAccess } from '@/features/auth/components/RequireAccess';

/**
 * Role-gated wrapper. Delegates to the single RequireAccess gate.
 * Backend remains the authority; this only hides UI.
 */
export function RequireRole({ roles, children }: { roles: string | string[]; children: ReactNode }) {
  return <RequireAccess roles={roles}>{children}</RequireAccess>;
}
