import { useEffect, type ReactNode } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { queryClient } from '@/lib/query-client';
import { useAuthStore } from '@/app/store';
import { endSessionSafely } from '@/app/session-end';
import { ToastProvider } from '@/shared/components/feedback/Toast';
import { SessionEndOverlay } from '@/shared/components/feedback/SessionEndOverlay';
import { UpdateAvailableToast } from '@/shared/components/feedback/UpdateAvailableToast';
import { AppErrorBoundary } from '@/shared/components/feedback/AppErrorBoundary';
import { RealtimeSocketProvider } from '@/shared/providers/RealtimeSocketProvider';
import { OfflineSyncBridge } from '@/shared/providers/OfflineSyncBridge';
import { LocaleProvider } from '@/shared/providers/LocaleProvider';

function SessionHydrator({ children }: { children: ReactNode }) {
  const hydrate = useAuthStore((s) => s.hydrate);
  useEffect(() => {
    void hydrate();
    // Customer portal shells restore their own volatile token through this
    // refresh. Re-running hydrate() there would call /auth/refresh and dispatch
    // wh-session-refresh again, causing an infinite request storm; the
    // customer notification hook already listens to this event directly.
    const onRefresh = () => {
      if (window.location.pathname.startsWith('/customer')) return;
      void hydrate();
    };
    // Token truly expired/revoked: show the short notice, then clear.
    const onExpired = () => void endSessionSafely('expired');
    const onStorage = (e: StorageEvent) => {
      // L6: Cross-tab logout & refresh synchronization
      if (e.key === 'wh-staff-session') {
        if (!e.newValue) {
          void endSessionSafely('signed-out');
        } else {
          void hydrate();
        }
      }
    };
    window.addEventListener('wh-session-refresh', onRefresh);
    window.addEventListener('wh-session-expired', onExpired);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener('wh-session-refresh', onRefresh);
      window.removeEventListener('wh-session-expired', onExpired);
      window.removeEventListener('storage', onStorage);
    };
  }, [hydrate]);
  return <>{children}</>;
}

export function Providers({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={queryClient}>
      <LocaleProvider>
        <ToastProvider>
          <RealtimeSocketProvider>
            <AppErrorBoundary>
              <SessionHydrator>{children}</SessionHydrator>
            </AppErrorBoundary>
            <OfflineSyncBridge />
            <SessionEndOverlay />
            <UpdateAvailableToast />
          </RealtimeSocketProvider>
        </ToastProvider>
      </LocaleProvider>
    </QueryClientProvider>
  );
}

