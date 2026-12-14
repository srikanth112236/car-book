import type { ReactNode } from 'react';
import { RequireAccess } from '@/features/auth/components/RequireAccess';

/**
 * Permission-gated wrapper. Delegates to the single RequireAccess gate.
 * Backend remains the authority on every request.
 */
export function RequirePermission({
  permission,
  match = 'all',
  feature,
  children,
}: {
  permission: string | string[] | readonly string[];
  match?: 'all' | 'any';
  feature?: string;
  children: ReactNode;
}) {
  return <RequireAccess permission={permission} match={match} feature={feature}>{children}</RequireAccess>;
}
