import { useEffect, type ReactNode } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { queryClient } from '@/lib/query-client';
import { useAuthStore } from '@/app/store';
import { ToastProvider } from '@/shared/components/feedback/Toast';
import { RealtimeSocketProvider } from '@/shared/providers/RealtimeSocketProvider';

function SessionHydrator({ children }: { children: ReactNode }) {
  const hydrate = useAuthStore((s) => s.hydrate);
  const clear = useAuthStore((s) => s.clear);
  useEffect(() => {
    void hydrate();
    const onRefresh = () => void hydrate();
    const onExpired = () => clear();
    const onStorage = (e: StorageEvent) => {
      // L6: Cross-tab logout & refresh synchronization
      if (e.key === 'wh-staff-session') {
        if (!e.newValue) {
          clear();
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
  }, [hydrate, clear]);
  return <>{children}</>;
}

export function Providers({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <RealtimeSocketProvider>
          <SessionHydrator>{children}</SessionHydrator>
        </RealtimeSocketProvider>
      </ToastProvider>
    </QueryClientProvider>
  );
}

