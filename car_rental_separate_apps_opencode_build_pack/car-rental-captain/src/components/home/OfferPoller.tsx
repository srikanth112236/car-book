import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { memo, useEffect, useRef } from 'react';
import { api } from '../../api/client';
import { useSession } from '../../auth/SessionContext';
import type { WorkMode } from './ShiftCommandDeck';

type OfferPollerProps = {
  workMode: WorkMode;
  isOnline: boolean;
  onActiveRideChange?: (ride: { rideId: string; status: string } | null) => void;
};

/**
 * Headless active-ride poller isolated from CaptainHomeScreen.
 * Resumes an already-active trip automatically, while incoming ride offers
 * stay in-place via GlobalOfferOverlay (no jarring redirect to /offer).
 */
export const OfferPoller = memo(function OfferPoller({
  isOnline,
  workMode: _workMode,
  onActiveRideChange,
}: OfferPollerProps) {
  const { ready, rider } = useSession();
  const enabled = Boolean(ready && rider && isOnline);

  const activeRideQuery = useQuery({
    queryKey: ['captain-active-ride-check'],
    enabled,
    refetchInterval: enabled ? 6000 : false,
    queryFn: () => api<{ rideId?: string; status?: string } | null>('/rider/rides/active'),
  });

  useEffect(() => {
    if (__DEV__ && activeRideQuery.isError) {
      console.warn('[OfferPoller] /rider/rides/active failed:', activeRideQuery.error);
    }
  }, [activeRideQuery.isError, activeRideQuery.error]);

  const openedRideRef = useRef<string | null>(null);

  useEffect(() => {
    const active = activeRideQuery.data;
    const isActive = Boolean(
      active?.rideId &&
        active.status &&
        !['completed', 'cancelled', 'expired', 'closed'].includes(active.status),
    );
    if (onActiveRideChange) {
      onActiveRideChange(
        isActive && active?.rideId && active.status
          ? { rideId: active.rideId, status: active.status }
          : null,
      );
    }
    if (!isActive) {
      openedRideRef.current = null;
      return;
    }
    if (active?.rideId && openedRideRef.current !== active.rideId) {
      openedRideRef.current = active.rideId;
      router.push({ pathname: '/active-ride', params: { rideId: active.rideId } });
    }
  }, [activeRideQuery.data, onActiveRideChange]);

  return null;
});
