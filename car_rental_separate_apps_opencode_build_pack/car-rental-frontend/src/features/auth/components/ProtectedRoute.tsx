import { Navigate } from 'react-router-dom';
import type { ReactNode } from 'react';
import { useAuthStore } from '@/app/store';
import { Skeleton } from '@/shared/components/feedback/Skeleton';

export function ProtectedRoute({ children }: { children: ReactNode }) {
  const user = useAuthStore((s) => s.user);
  const hydrated = useAuthStore((s) => s.hydrated);
  if (!hydrated) {
    return (
      <div className="p-6">
        <Skeleton className="h-10 w-64" />
      </div>
    );
  }
  if (!user) return <Navigate to="/login" replace />;
  if (String(user.role || '').toUpperCase() === 'CUSTOMER') {
    return <Navigate to="/customer/dashboard" replace />;
  }
  if (user.mustChangePassword === true || user.isTemporaryPassword === true) {
    return <Navigate to="/login" replace />;
  }
  return <>{children}</>;
}
