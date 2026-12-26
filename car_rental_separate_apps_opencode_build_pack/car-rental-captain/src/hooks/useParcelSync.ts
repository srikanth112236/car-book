import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { io } from 'socket.io-client';
import { API_BASE, getAccessToken } from '../api/client';
import { resolveRewardsSocketOrigin } from '../lib/rewardsSync';

const PARCEL_JOB_EVENTS = [
  'delivery.updated',
  'delivery.status',
  'delivery.assigned',
  'parcel.updated',
  'job.updated',
] as const;

/**
 * WebSocket-first sync for Pilot active parcel job.
 * Connects to the token-bound `/rides` subject room and invalidates
 * `['captain-active-delivery']` on connect, foreground, or job events.
 */
export function useParcelSync(enabled = true): { isLive: boolean } {
  const qc = useQueryClient();
  const [isLive, setIsLive] = useState(false);

  useEffect(() => {
    if (!enabled) return undefined;
    const token = getAccessToken();
    if (!token) {
      setIsLive(false);
      return undefined;
    }

    const invalidate = () => {
      void qc.invalidateQueries({ queryKey: ['captain-active-delivery'] });
    };

    const socket = io(`${resolveRewardsSocketOrigin(API_BASE)}/rides`, {
      transports: ['websocket'],
      auth: (cb: (data: Record<string, unknown>) => void) =>
        cb({ token: getAccessToken() ?? '' }),
      reconnection: true,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 15000,
    });

    socket.on('connect', () => {
      socket.emit('subject:subscribe', {});
      setIsLive(true);
      invalidate();
    });
    socket.on('disconnect', () => setIsLive(false));
    socket.on('connect_error', () => setIsLive(false));
    for (const event of PARCEL_JOB_EVENTS) {
      socket.on(event, invalidate);
    }

    const appSub = AppState.addEventListener('change', (state) => {
      if (state === 'active') invalidate();
    });

    return () => {
      appSub.remove();
      socket.removeAllListeners();
      socket.disconnect();
    };
  }, [enabled, qc]);

  return { isLive: enabled && isLive };
}
