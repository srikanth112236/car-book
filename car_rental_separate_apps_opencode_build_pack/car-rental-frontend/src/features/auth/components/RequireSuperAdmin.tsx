import React from 'react';
import { Navigate } from 'react-router-dom';
import type { ReactNode } from 'react';
import { useAuthStore } from '@/app/store';
import { Skeleton } from '@/shared/components/feedback/Skeleton';

export function RequireSuperAdmin({ children }: { children: ReactNode }) {
  const user = useAuthStore((s) => s.user);
  const hydrated = useAuthStore((s) => s.hydrated);

  if (!hydrated) {
    return (
      <div className="p-6">
        <Skeleton className="h-10 w-64" />
      </div>
    );
  }

  if (!user) {
    return <Navigate to="/login" replace />;
  }

  if (!user.isPlatformSuperAdmin && String(user.role || '').toUpperCase() !== 'BILLING_MANAGER') {
    return <Navigate to="/403" replace />;
  }

  return <>{children}</>;
}
