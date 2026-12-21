import { useEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useAuthStore } from '@/app/store';
import { useToast } from '@/shared/components/feedback/Toast';
import { flushQueuedInspections } from '@/features/bookings/offline/sync';
import { flushDriverActions } from '@/shared/lib/driver-trip-offline';
import { resolveSafePushDeepLink } from '@/shared/lib/push-deep-links';
import { enableDeviceNotifications, pushSupported } from '@/shared/lib/push-notifications';

/**
 * Flushes handover submissions saved while offline. Runs on start and whenever
 * the browser reports that the connection is back. It never prompts and never
 * discards an entry; failures stay queued with their last error.
 */
export function OfflineSyncBridge() {
  const toast = useToast();
  const queryClient = useQueryClient();
  const user = useAuthStore((state) => state.user);
  const running = useRef(false);

  useEffect(() => {
    let mounted = true;

    const run = async () => {
      if (running.current || (typeof navigator !== 'undefined' && !navigator.onLine)) return;
      running.current = true;
      try {
        if (user?.companyId) {
          const result = await flushQueuedInspections();
          if (!mounted) return;
          if (result.synced > 0) {
            toast(
              result.merged > 0
                ? `${result.merged} saved handover${result.merged === 1 ? '' : 's'} merged into a submitted record.`
                : `${result.synced} saved handover${result.synced === 1 ? '' : 's'} synced from this device.`,
              'ok',
            );
            void queryClient.invalidateQueries({ queryKey: ['admin', 'bookings'] });
            void queryClient.invalidateQueries({ queryKey: ['approvals-inbox'] });
          }
          if (result.failed > 0) {
            toast(result.firstError || 'A saved handover could not be synced.', 'danger');
          }
          const driverResult = await flushDriverActions(String(user.companyId), String(user._id));
          if (!mounted) return;
          if (driverResult.synced > 0) {
            toast(
              `${driverResult.synced} saved driver action${driverResult.synced === 1 ? '' : 's'} synced.`,
              'ok',
            );
            void queryClient.invalidateQueries({ queryKey: ['driver'] });
            void queryClient.invalidateQueries({ queryKey: ['bookings'] });
          }
          if (driverResult.failed > 0) {
            toast(driverResult.firstError || 'A saved driver action could not be synced.', 'danger');
          }
        }
        // Lazy-load ride queue code so rider/customer API code stays out of the entry chunk.
        const { flushRidesOfflineActions } = await import('@/shared/lib/rides-offline-actions');
        const ridesResult = await flushRidesOfflineActions();
        if (!mounted) return;
        if (ridesResult.synced > 0) {
          toast(
            `${ridesResult.synced} saved ride action${ridesResult.synced === 1 ? '' : 's'} synced.`,
            'ok',
          );
          void queryClient.invalidateQueries({ queryKey: ['rides'] });
          void queryClient.invalidateQueries({ queryKey: ['rider'] });
        }
        if (ridesResult.failed > 0) {
          toast(ridesResult.firstError || 'A saved ride action could not be synced.', 'danger');
        }
      } catch {
        /* connectivity may have changed again; the queue stays intact */
      } finally {
        running.current = false;
      }
    };

    void run();
    window.addEventListener('online', run);
    const onMessage = (event: MessageEvent) => {
      if (event.data?.type === 'WH_SYNC_INSPECTIONS' || event.data?.type === 'WH_PUSH_RECEIVED') {
        try {
          if (event.data?.type === 'WH_PUSH_RECEIVED' && typeof window !== 'undefined') {
            window.dispatchEvent(
              new CustomEvent('wh:ride-push-received', { detail: event.data.payload }),
            );
          }
        } catch {
          /* foreground push notification event is best-effort */
        }
        void run();
        return;
      }
      if (event.data?.type === 'WH_PUSH_OPEN') {
        const resolved = resolveSafePushDeepLink(String(event.data.deepLink || '/'), window.location.origin);
        if (!resolved.ok) return;
        try {
          window.location.assign(resolved.target.href);
        } catch {
          /* ignore malformed deep link */
        }
        return;
      }
      if (event.data?.type === 'WH_PUSH_RESUBSCRIBE' && pushSupported() && Notification.permission === 'granted') {
        void enableDeviceNotifications().catch(() => undefined);
      }
    };
    navigator.serviceWorker?.addEventListener('message', onMessage);
    if (navigator.serviceWorker && 'serviceWorker' in navigator) {
      void navigator.serviceWorker.ready
        .then((registration: any) => {
          registration.sync?.register('wh-inspection-sync').catch(() => undefined);
          registration.periodicSync
            ?.register('wh-inspection-sync', { minInterval: 15 * 60 * 1000 })
            .catch(() => undefined);
        })
        .catch(() => undefined);
    }
    return () => {
      mounted = false;
      window.removeEventListener('online', run);
      navigator.serviceWorker?.removeEventListener('message', onMessage);
    };
  }, [queryClient, toast, user?.companyId]);

  return null;
}
