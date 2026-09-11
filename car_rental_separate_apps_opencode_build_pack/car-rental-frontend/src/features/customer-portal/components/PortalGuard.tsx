import { useEffect } from 'react';
import { Navigate } from 'react-router-dom';
import type { ReactNode } from 'react';
import { usePortalStore } from '@/features/customer-portal/store';
import { useAuthStore } from '@/app/store';
import { Skeleton } from '@/shared/components/feedback/Skeleton';
import { Button } from '@/shared/components/ui/Button';

/** Strict Security Portal Guard — Requires authenticated customer session, redirects unauthenticated visitors to login. */
export function PortalGuard({ children }: { children: ReactNode }) {
  const phone = usePortalStore((s) => s.phone);
  const hydrated = useAuthStore((s) => s.hydrated);
  const snapshot = usePortalStore((s) => s.snapshot);
  const loading = usePortalStore((s) => s.loading);
  const error = usePortalStore((s) => s.error);
  const refresh = usePortalStore((s) => s.refresh);
  const logout = usePortalStore((s) => s.logout);

  useEffect(() => {
    if (phone && !snapshot && !loading && !error) {
      void refresh();
    }
  }, [phone, snapshot, loading, error, refresh]);

  if (!hydrated) {
    return (
      <div className="py-12 space-y-4 max-w-2xl mx-auto">
        <Skeleton className="h-24 w-full rounded-2xl" />
      </div>
    );
  }

  // STRICT ACCESS CONTROL: Redirect unauthenticated visitors to customer portal login
  if (!phone && !snapshot) {
    return <Navigate to="/customer/login" replace />;
  }

  if (phone && loading && !snapshot) {
    return (
      <div className="py-12 space-y-4 max-w-2xl mx-auto">
        <Skeleton className="h-24 w-full rounded-2xl" />
        <Skeleton className="h-48 w-full rounded-2xl" />
      </div>
    );
  }

  if (phone && error && !snapshot) {
    return (
      <div className="py-12 text-center max-w-md mx-auto space-y-4">
        <div className="rounded-2xl border border-red-200 bg-red-50 p-6 space-y-3">
          <div className="text-2xl">⚠️</div>
          <h3 className="font-bold text-slate-900 text-base">Unable to load trip records</h3>
          <p className="text-xs text-slate-600">{error}</p>
          <div className="flex justify-center gap-2 pt-2">
            <Button size="sm" onClick={() => void refresh()}>
              Try Again
            </Button>
            <Button size="sm" variant="secondary" onClick={logout}>
              Sign Out
            </Button>
          </div>
        </div>
      </div>
    );
  }

  return <>{children}</>;
}
